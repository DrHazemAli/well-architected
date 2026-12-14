#!/usr/bin/env python3
"""Find SQL that touches tenant-scoped tables without a tenant predicate, and validate a tenancy model.

Usage:
    # scan SQL files and SQL string literals in source code
    python3 scripts/tenant_scope_check.py --config TENANCY.yaml PATH [PATH ...] [--json]
    # validate a tenancy model (silo / pool / bridge per tier, noisy-neighbour controls)
    python3 scripts/tenant_scope_check.py --model MODEL.yaml [--json]
    # both at once
    python3 scripts/tenant_scope_check.py --config TENANCY.yaml --model MODEL.yaml PATH [...]

Config (--config, YAML or JSON):

    tenant_column: tenant_id          # default tenant column for every table
    tables:                           # tables whose rows belong to one tenant
      - orders
      - name: invoices
        tenant_column: account_id     # per-table override
      - name: audit_events
        rls: true                     # PostgreSQL row-level security enforces it too: missing predicate = WARN
    global_tables: [countries, plans] # optional; shared reference data, never flagged

Scan (PATH: files or directories; directories are walked, skipping .git, node_modules, vendor,
dist, build, .venv, __pycache__). Files ending in .sql are split into statements on semicolons.
In source files (.py .ts .tsx .js .mjs .cjs .java .kt .go .cs .php .rb) the tool extracts string
literals (quoted, triple-quoted, backtick and text-block strings), joins literals separated only by
whitespace, '+' or '.', and keeps those that start like a SQL statement:
SELECT ... FROM, WITH ... AS (, UPDATE x SET, DELETE FROM, INSERT INTO.

For each statement it finds every instance of a tenant-scoped table (FROM lists, JOIN, UPDATE,
DELETE FROM, INSERT INTO) with its alias, then looks for tenant predicates: `q.col = <operand>`,
`<operand> = q.col`, `q.col IN (...)`, `q.col = ANY(...)`. An operand that is another tenant column
(`b.tenant_id = a.tenant_id`) links two instances; any other operand (a bind parameter, a literal,
current_setting(...), a subquery) binds the instance to a tenant. An instance is scoped when it is
bound directly or through a chain of links. An unqualified `col = ?` counts only when the statement
has exactly one tenant-scoped instance. The SET list of an UPDATE is ignored (an assignment is not a
filter).

Rules (FAIL makes the exit code 1):
  FAIL missing-tenant-predicate   a tenant-scoped table instance is not bound to a tenant (WARN when
                                  the table is marked rls: true)
  FAIL insert-without-tenant      INSERT into a tenant-scoped table whose column list lacks the tenant
                                  column, or has no column list
  FAIL allow-without-reason       a suppression comment has no reason
  WARN or-in-tenant-statement     the statement has OR next to a tenant predicate; check parentheses
                                  (`tenant_id = ? AND a OR b` is not scoped)
  WARN tenant-column-updated      UPDATE assigns the tenant column (moves rows between tenants)
  WARN ambiguous-tenant-predicate an unqualified tenant predicate in a statement with several
                                  tenant-scoped instances
Suppression: a comment containing `tenant-scope: allow reason: <why>` on the line of the statement
or literal, or up to two lines above it (or inside the SQL text).

Model (--model, YAML or JSON):

    tenant_context: verified-token-claim:tid   # where the request's tenant identity comes from
    tiers:
      - name: standard
        model: pool                           # silo | pool | bridge
        data_isolation: row_level_security   # row_level_security | schema_per_tenant | tenant_column
        noisy_neighbour:
          rate_limit_rps: 50                  # per-tenant request rate limit
          quotas: {storage_gb: 10, query_timeout_s: 10}
          per_tenant_metrics: true
      - name: enterprise
        model: bridge
        components: {compute: pool, database: silo}   # bridge mixes silo and pool components

Model rules (silo, pool and bridge as defined in the AWS Well-Architected SaaS Lens):
  FAIL tenant-context             no tenant_context, or one that names a client-controlled source
                                  (request body, query string, unsigned header)
  FAIL tenancy-model              model is not silo, pool or bridge; duplicate tier names
  FAIL bridge-components          a bridge tier without components, or whose components are not a
                                  mix of silo and pool
  FAIL data-isolation             a tier with a pooled database has no data_isolation, or an unknown one
  WARN data-isolation             data_isolation: tenant_column relies on application code alone; run this
                                  scanner in CI and consider row-level security
  FAIL noisy-neighbour            a tier with pooled compute has no positive noisy_neighbour.rate_limit_rps
  WARN noisy-neighbour            a tier with pooled compute or database has no quotas
  WARN per-tenant-metrics         a tier does not set per_tenant_metrics: true (needed for noisy-neighbour
                                  detection and cost attribution)

Limits: regex-based; not a SQL parser. It does not follow ORM query builders, stored procedures,
views, dynamic SQL assembled from fragments far apart, or SQL whose table name is interpolated. It
cannot prove the bound value is the *current request's* tenant (a hard-coded literal passes). Use it
as a CI tripwire next to database-enforced isolation (row-level security) and tests.
Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input. Deterministic, standard library plus
PyYAML for YAML input; reads files as text and never executes them.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "tenant-scope-check"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", ".venv", "__pycache__"}
SOURCE_EXT = {".py", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".java", ".kt", ".go", ".cs", ".php", ".rb"}
SINGLE_QUOTE_STRINGS = {".py", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".php", ".rb"}
HASH_COMMENTS = {".py", ".rb", ".php"}
IDENT = r'(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$]*)'
QNAME = rf"{IDENT}(?:\s*\.\s*{IDENT})*"
KEYWORDS = {"where", "join", "inner", "left", "right", "full", "cross", "outer", "on", "using", "group", "order",
            "limit", "offset", "set", "union", "having", "returning", "natural", "lateral", "window", "for",
            "values", "select", "as", "fetch", "into", "when", "then", "do"}
ISOLATION = {"row_level_security", "schema_per_tenant", "tenant_column"}
SQL_START = re.compile(
    r"^\s*(?:SELECT\b.*\bFROM\b|WITH\s+(?:RECURSIVE\s+)?\w+.*\bAS\s*\(|UPDATE\s+\S+\s+(?:(?:AS\s+)?\w+\s+)?SET\b|"
    r"DELETE\s+FROM\b|INSERT\s+INTO\b)", re.I | re.S)
ALLOW_RE = re.compile(r"tenant-scope:\s*allow\b(?:.*?\breason:\s*(\S.*?))?\s*(?:\*/|-->)?\s*$", re.I)


class InputProblem(Exception):
    pass


def load(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    else:
        try:
            import yaml  # PyYAML, only needed for YAML input
        except ImportError as exc:
            raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
        try:
            data = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            raise InputProblem(f"{path} is not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem(f"{path} must contain a mapping")
    return data


def last_ident(name: str) -> str:
    part = re.findall(IDENT, name)[-1]
    return part[1:-1].lower() if part[0] in "\"`[" else part.lower()


# ------------------------------------------------------------------ config
def parse_config(data: dict) -> dict:
    default_col = data.get("tenant_column", "tenant_id")
    if not isinstance(default_col, str) or not re.fullmatch(r"[A-Za-z_]\w*", default_col):
        raise InputProblem("tenant_column must be a plain column name")
    raw = data.get("tables")
    if not isinstance(raw, list) or not raw:
        raise InputProblem("config 'tables' must be a non-empty list")
    tables = {}
    for i, t in enumerate(raw, 1):
        if isinstance(t, str):
            t = {"name": t}
        if not isinstance(t, dict) or not isinstance(t.get("name"), str) or not t["name"].strip():
            raise InputProblem(f"tables[{i}] must be a name or a mapping with 'name'")
        col = t.get("tenant_column", default_col)
        if not isinstance(col, str) or not re.fullmatch(r"[A-Za-z_]\w*", col):
            raise InputProblem(f"tables[{i}].tenant_column must be a plain column name")
        rls = t.get("rls", False)
        if not isinstance(rls, bool):
            raise InputProblem(f"tables[{i}].rls must be true or false")
        tables[t["name"].strip().lower()] = {"column": col.lower(), "rls": rls}
    globals_ = data.get("global_tables") or []
    if not isinstance(globals_, list):
        raise InputProblem("global_tables must be a list")
    overlap = sorted(set(tables) & {str(g).lower() for g in globals_})
    if overlap:
        raise InputProblem(f"tables listed as both tenant-scoped and global: {', '.join(overlap)}")
    return {"tables": tables, "global_tables": sorted(str(g).lower() for g in globals_)}


# ------------------------------------------------------------------ extraction
def split_sql(text: str) -> list[tuple[int, str]]:
    out, buf, line, start, i, n = [], [], 1, None, 0, len(text)
    while i < n:
        ch = text[i]
        if ch == "-" and text.startswith("--", i):
            end = text.find("\n", i)
            end = n if end == -1 else end
            buf.append(text[i:end])
            i = end
            continue
        if ch == "/" and text.startswith("/*", i):
            end = text.find("*/", i + 2)
            end = n if end == -1 else end + 2
            buf.append(text[i:end])
            line += text[i:end].count("\n")
            i = end
            continue
        if ch in "'\"":
            j = i + 1
            while j < n and not (text[j] == ch and not (j + 1 < n and text[j + 1] == ch)):
                j += 2 if text[j] == ch else 1
            chunk = text[i:j + 1]
            if start is None:
                start = line
            buf.append(chunk)
            line += chunk.count("\n")
            i = j + 1
            continue
        if ch == ";":
            stmt = "".join(buf)
            if stmt.strip():
                out.append((start or line, stmt))
            buf, start = [], None
            i += 1
            continue
        if ch == "\n":
            line += 1
        elif not ch.isspace() and start is None:
            start = line
        buf.append(ch)
        i += 1
    if "".join(buf).strip():
        out.append((start or line, "".join(buf)))
    return out


def source_literals(text: str, ext: str) -> list[tuple[int, str]]:
    """Return (line, value) for string literals, joining literals separated by whitespace, + or ."""
    lits: list[tuple[int, int, int, str]] = []  # (start offset, end offset, line, value)
    i, n, line = 0, len(text), 1
    while i < n:
        ch = text[i]
        if ch == "\n":
            line += 1
            i += 1
            continue
        if text.startswith("//", i) and ext not in {".py", ".rb"}:
            end = text.find("\n", i)
            i = n if end == -1 else end
            continue
        if text.startswith("/*", i) and ext not in {".py", ".rb"}:
            end = text.find("*/", i + 2)
            end = n if end == -1 else end + 2
            line += text[i:end].count("\n")
            i = end
            continue
        if ch == "#" and ext in HASH_COMMENTS:
            end = text.find("\n", i)
            i = n if end == -1 else end
            continue
        triple = text[i:i + 3]
        if triple in ('"""', "'''") and (triple == '"""' or ext == ".py"):
            end = text.find(triple, i + 3)
            end = n if end == -1 else end
            value = text[i + 3:end]
            lits.append((i, end + 3, line, value))
            line += text[i:end + 3].count("\n")
            i = end + 3
            continue
        if ch == "`" and ext in {".ts", ".tsx", ".js", ".mjs", ".cjs", ".go"}:
            j = i + 1
            while j < n and text[j] != "`":
                j += 2 if text[j] == "\\" and ext != ".go" else 1
            value = text[i + 1:j]
            lits.append((i, j + 1, line, value))
            line += text[i:j + 1].count("\n")
            i = j + 1
            continue
        if ch == '"' or (ch == "'" and ext in SINGLE_QUOTE_STRINGS):
            verbatim = ext == ".cs" and i > 0 and text[i - 1] == "@"
            j = i + 1
            while j < n and text[j] != ch:
                if verbatim and text[j] == '"' and j + 1 < n and text[j + 1] == '"':
                    j += 2
                    continue
                if text[j] == "\\" and not verbatim:
                    j += 2
                    continue
                if text[j] == "\n" and not verbatim:
                    break
                j += 1
            value = text[i + 1:j]
            lits.append((i, j + 1, line, value))
            line += text[i:j + 1].count("\n")
            i = j + 1
            continue
        i += 1
    merged: list[tuple[int, str]] = []
    prev_end = None
    for start, end, ln, value in lits:
        if merged and prev_end is not None and re.fullmatch(r"[\s+.\\]*", text[prev_end:start]):
            merged[-1] = (merged[-1][0], merged[-1][1] + " " + value)
        else:
            merged.append((ln, value))
        prev_end = end
    return [(ln, v) for ln, v in merged if SQL_START.match(v)]


# ------------------------------------------------------------------ analysis
def strip_comments(sql: str) -> str:
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    return re.sub(r"--[^\n]*", " ", sql)


def instances(sql: str, tables: dict) -> list[dict]:
    found = []

    def add(name: str, alias: str | None, kind: str) -> None:
        key = last_ident(name)
        if key in tables:
            a = alias.lower() if alias and alias.lower() not in KEYWORDS else None
            found.append({"table": key, "alias": a, "kind": kind, "column": tables[key]["column"]})

    for m in re.finditer(rf"\bFROM\s+(.+?)(?=\b(?:WHERE|GROUP|ORDER|LIMIT|OFFSET|JOIN|INNER|LEFT|RIGHT|FULL|CROSS|NATURAL|"
                         rf"UNION|EXCEPT|INTERSECT|HAVING|RETURNING|ON|USING|WINDOW|FOR)\b|\)|;|$)", sql, re.I | re.S):
        for item in m.group(1).split(","):
            item = item.strip()
            im = re.match(rf"^(?:ONLY\s+)?({QNAME})(?:\s+(?:AS\s+)?({IDENT}))?\s*$", item, re.I)
            if im and not item.startswith("("):
                add(im.group(1), im.group(2), "from")
    for m in re.finditer(rf"\bJOIN\s+(?:LATERAL\s+)?({QNAME})(?:\s+(?:AS\s+)?({IDENT}))?", sql, re.I):
        add(m.group(1), m.group(2), "join")
    m = re.match(rf"^\s*(?:WITH\b.*?\)\s*)?UPDATE\s+(?:ONLY\s+)?({QNAME})(?:\s+(?:AS\s+)?({IDENT}))?\s+SET\b", sql, re.I | re.S)
    if m:
        add(m.group(1), m.group(2), "update")
    return found


def analyse(sql_raw: str, cfg: dict) -> list[tuple[str, str, str]]:
    """Return findings (severity, rule, message) for one statement."""
    tables = cfg["tables"]
    sql = " ".join(strip_comments(sql_raw).split())
    out: list[tuple[str, str, str]] = []
    # INSERT column lists
    for m in re.finditer(rf"\bINSERT\s+INTO\s+({QNAME})\s*(\(([^)]*)\))?", sql, re.I):
        key = last_ident(m.group(1))
        if key not in tables:
            continue
        col = tables[key]["column"]
        cols = [last_ident(c) for c in m.group(3).split(",") if c.strip()] if m.group(2) else None
        if cols is None:
            out.append(("FAIL", "insert-without-tenant", f"INSERT INTO {key} without a column list; name {col} explicitly"))
        elif col not in cols:
            out.append(("FAIL", "insert-without-tenant", f"INSERT INTO {key} does not set {col}"))
    insts = instances(sql, tables)
    if not insts:
        return out
    # UPDATE: assignments are not filters
    filt = sql
    um = re.search(r"\bSET\b(.*?)(?=\bWHERE\b|\bFROM\b|\bRETURNING\b|$)", sql, re.I | re.S) if re.search(r"\bUPDATE\b", sql, re.I) else None
    if um:
        for inst in insts:
            if re.search(rf"(?:^|[\s,.])\"?{inst['column']}\"?\s*=", um.group(1), re.I):
                out.append(("WARN", "tenant-column-updated", f"UPDATE assigns {inst['column']} on {inst['table']}; rows can move between tenants"))
                break
        filt = sql[:um.start()] + " " + sql[um.end():]
    cols = sorted({i["column"] for i in insts})
    names_by_qual: dict[str, list[int]] = {}
    for idx, inst in enumerate(insts):
        for q in {inst["alias"], inst["table"]} - {None}:
            names_by_qual.setdefault(q, []).append(idx)
    parent = list(range(len(insts) + 1))  # last node = "bound"
    bound = len(insts)

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        parent[find(a)] = find(b)

    ref_rx = rf"(?:({IDENT})\s*\.\s*)?\"?\b({'|'.join(map(re.escape, cols))})\b\"?"
    ambiguous = False

    def targets(qual: str | None, col: str) -> list[int]:
        nonlocal ambiguous
        if qual:
            q = last_ident(qual)
            return [i for i in names_by_qual.get(q, []) if insts[i]["column"] == col]
        same = [i for i, inst in enumerate(insts) if inst["column"] == col]
        if len(insts) == 1:
            return same
        ambiguous = True
        return []

    has_pred = False
    for m in re.finditer(ref_rx, filt, re.I):
        qual, col = m.group(1), m.group(2).lower()
        if qual and qual.lower() in KEYWORDS:
            qual = None
        after = filt[m.end():]
        before = filt[:m.start()]
        if re.search(r"(?:%\(|[:@$#{])$", before):
            continue  # a named bind parameter such as :tenant_id, @tenant_id or %(tenant_id)s, not a column
        am = re.match(r"\s*(=\s*ANY\s*\(|IN\s*\(|=)\s*(.*)", after, re.I | re.S)
        bm = re.search(r"(\S+?)\s*(?<![<>!=])=\s*$", before)
        if not am and not (bm and not re.fullmatch(ref_rx, bm.group(1), re.I)):
            continue
        src = targets(qual, col)
        if am:
            has_pred = True
            rest = am.group(2)
            om = re.match(ref_rx, rest, re.I) if am.group(1).strip() == "=" else None
            if om and (om.group(1) is None or om.group(1).lower() not in KEYWORDS) and om.group(0).strip():
                dst = targets(om.group(1), om.group(2).lower())
                for a in src:
                    for b in dst:
                        union(a, b)
            else:
                for a in src:
                    union(a, bound)
        elif bm and not re.fullmatch(ref_rx, bm.group(1), re.I):
            has_pred = True
            for a in src:
                union(a, bound)
    if ambiguous:
        out.append(("WARN", "ambiguous-tenant-predicate",
                    "unqualified tenant predicate in a statement with several tenant-scoped tables; qualify it with the alias"))
    for idx, inst in enumerate(insts):
        if find(idx) != find(bound):
            label = inst["table"] + (f" (alias {inst['alias']})" if inst["alias"] else "")
            sev = "WARN" if tables[inst["table"]]["rls"] else "FAIL"
            note = "; row-level security is declared, so the database still filters it" if sev == "WARN" else ""
            out.append((sev, "missing-tenant-predicate",
                        f"{label} has no predicate binding {inst['column']} to a tenant{note}"))
    if has_pred and re.search(r"\bOR\b", filt, re.I):
        out.append(("WARN", "or-in-tenant-statement", "OR next to a tenant predicate; make sure the tenant filter is ANDed around it"))
    return out


def allow_for(lines: list[str], line: int, sql: str) -> tuple[bool, str | None]:
    window = lines[max(0, line - 3):line] + sql.splitlines()
    for text in window:
        m = ALLOW_RE.search(text)
        if m:
            return True, (m.group(1) or "").strip() or None
    return False, None


def scan(paths: list[Path], cfg: dict) -> tuple[list[dict], int, int]:
    files: list[Path] = []
    for p in paths:
        if p.is_dir():
            for f in sorted(p.rglob("*")):
                if f.is_file() and not any(part in SKIP_DIRS for part in f.relative_to(p).parts) \
                        and (f.suffix.lower() == ".sql" or f.suffix.lower() in SOURCE_EXT):
                    files.append(f)
        elif p.is_file():
            files.append(p)
        else:
            raise InputProblem(f"{p} does not exist")
    findings, statements = [], 0
    for f in files:
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            raise InputProblem(f"cannot read {f}: {exc}") from exc
        ext = f.suffix.lower()
        if ext == ".sql":
            stmts = split_sql(text)
        elif ext in SOURCE_EXT:
            stmts = source_literals(text, ext)
        else:
            raise InputProblem(f"{f}: unsupported file type {ext or '(none)'}")
        lines = text.splitlines()
        for line, sql in stmts:
            if not strip_comments(sql).strip():
                continue
            results = analyse(sql, cfg)
            statements += 1
            if not results:
                continue
            allowed, reason = allow_for(lines, line, sql)
            snippet = " ".join(strip_comments(sql).split())[:140]
            for sev, rule, msg in results:
                if allowed and sev != "INFO":
                    if reason:
                        sev, msg = "ALLOW", f"{msg} [allowed: {reason}]"
                    else:
                        sev, rule, msg = "FAIL", "allow-without-reason", f"tenant-scope: allow needs 'reason: ...' ({rule})"
                findings.append({"severity": sev, "rule": rule, "file": f.as_posix(), "line": line,
                                 "message": msg, "sql": snippet})
    return findings, len(files), statements


# ------------------------------------------------------------------ model
def check_model(data: dict) -> list[dict]:
    out = []

    def add(sev, rule, where, msg):
        out.append({"severity": sev, "rule": rule, "file": "model", "line": 0, "message": f"{where}: {msg}", "sql": ""})

    ctx = data.get("tenant_context")
    if not isinstance(ctx, str) or not ctx.strip():
        add("FAIL", "tenant-context", "tenant_context", "missing; state where the tenant identity comes from (for example a verified token claim)")
    elif re.search(r"\b(body|query|querystring|query-string|unsigned)\b", ctx, re.I):
        add("FAIL", "tenant-context", "tenant_context", f"'{ctx}' is client-controlled; derive the tenant from authenticated identity")
    tiers = data.get("tiers")
    if not isinstance(tiers, list) or not tiers:
        raise InputProblem("model 'tiers' must be a non-empty list")
    names = set()
    for i, t in enumerate(tiers, 1):
        if not isinstance(t, dict):
            raise InputProblem(f"tiers[{i}] must be a mapping")
        name = str(t.get("name") or f"tier-{i}")
        where = f"tier {name}"
        if name in names:
            add("FAIL", "tenancy-model", where, "duplicate tier name")
        names.add(name)
        model = t.get("model")
        if model not in {"silo", "pool", "bridge"}:
            add("FAIL", "tenancy-model", where, f"model must be silo, pool or bridge, got {model!r}")
            continue
        comps = t.get("components") or {}
        if model == "bridge":
            vals = set(comps.values()) if isinstance(comps, dict) else set()
            if not isinstance(comps, dict) or not comps or not vals <= {"silo", "pool"} or vals != {"silo", "pool"}:
                add("FAIL", "bridge-components", where, "bridge needs components that mix silo and pool, e.g. {compute: pool, database: silo}")
                continue
        pooled_db = model == "pool" or (model == "bridge" and comps.get("database") == "pool")
        pooled_compute = model == "pool" or (model == "bridge" and comps.get("compute") == "pool")
        iso = t.get("data_isolation")
        if pooled_db:
            if iso not in ISOLATION:
                add("FAIL", "data-isolation", where, f"pooled database needs data_isolation: one of {', '.join(sorted(ISOLATION))}")
            elif iso == "tenant_column":
                add("WARN", "data-isolation", where, "tenant_column relies on application code alone; run tenant-scope-check in CI and consider row-level security")
        nn = t.get("noisy_neighbour") or {}
        if not isinstance(nn, dict):
            raise InputProblem(f"tiers[{i}].noisy_neighbour must be a mapping")
        if pooled_compute:
            rate = nn.get("rate_limit_rps")
            if isinstance(rate, bool) or not isinstance(rate, (int, float)) or rate <= 0:
                add("FAIL", "noisy-neighbour", where, "shared compute needs a positive noisy_neighbour.rate_limit_rps per tenant")
        if (pooled_compute or pooled_db) and not nn.get("quotas"):
            add("WARN", "noisy-neighbour", where, "shared resources without per-tenant quotas (storage, query time, concurrency)")
        if nn.get("per_tenant_metrics") is not True:
            add("WARN", "per-tenant-metrics", where, "set per_tenant_metrics: true to detect noisy neighbours and attribute cost")
    return out


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="*", type=Path, help="SQL or source files and directories to scan")
    parser.add_argument("--config", type=Path, help="tenant-scoped tables (YAML or JSON)")
    parser.add_argument("--model", type=Path, help="tenancy model to validate (YAML or JSON)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if not args.config and not args.model:
            raise InputProblem("give --config with paths to scan, --model to validate, or both")
        if args.paths and not args.config:
            raise InputProblem("scanning paths needs --config")
        if args.config and not args.paths:
            raise InputProblem("--config needs at least one path to scan")
        findings, nfiles, nstmts, cfg = [], 0, 0, None
        if args.config:
            cfg = parse_config(load(args.config))
            found, nfiles, nstmts = scan(args.paths, cfg)
            findings += found
        if args.model:
            findings += check_model(load(args.model))
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    order = {"FAIL": 0, "WARN": 1, "ALLOW": 2}
    findings.sort(key=lambda f: (order[f["severity"]], f["file"], f["line"], f["rule"], f["message"]))
    counts = {s: sum(1 for f in findings if f["severity"] == s) for s in ("FAIL", "WARN", "ALLOW")}
    report = {"schema_version": 1, "tool": TOOL, "ok": counts["FAIL"] == 0, "files": nfiles, "statements": nstmts,
              "tenant_tables": sorted(cfg["tables"]) if cfg else [], "model_checked": bool(args.model),
              "counts": counts, "findings": findings}
    if args.json:
        print(json.dumps(report, indent=2, sort_keys=True))
    else:
        verdict = "PASS" if report["ok"] else "FAIL"
        scope = []
        if cfg:
            scope.append(f"{nstmts} SQL statement(s) in {nfiles} file(s)")
        if args.model:
            scope.append("tenancy model")
        print(f"{verdict}: {' + '.join(scope)}: {counts['FAIL']} fail, {counts['WARN']} warn, {counts['ALLOW']} allowed")
        for f in findings:
            loc = f"{f['file']}:{f['line']}" if f["line"] else f["file"]
            tail = f" | {f['sql']}" if f["sql"] else ""
            print(f"[{f['severity']}] {f['rule']}: {loc}: {f['message']}{tail}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
