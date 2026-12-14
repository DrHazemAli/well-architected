#!/usr/bin/env python3
"""Find N+1 query patterns in a SQL query log: the same statement shape repeated within one request.

Usage:
    python3 scripts/n_plus_one.py LOG [--max-repeats N] [--pattern REGEX] [--top K] [--json]
    some-command | python3 scripts/n_plus_one.py - [...]

Input: a text log with one SQL statement per line. Blank lines and lines starting with '#' are
ignored. By default a line is either

    SELECT ...                          (no request id: every such line belongs to request "-")
    req-42<TAB>SELECT ...               (request id, a tab, then the statement)

For other log layouts pass --pattern, a Python regular expression with a named group "sql" and an
optional named group "request"; lines that do not match are skipped and counted. Example for a
PostgreSQL log whose log_line_prefix includes an application-set request id:

    --pattern '\\[req=(?P<request>[^\\]]+)\\].*?statement: (?P<sql>.+)$'

Normalisation (the "shape" of a statement), applied in this order:
  1. remove /* ... */ and -- comments; strip a trailing semicolon
  2. replace string literals ('...', with '' escapes) by ?
  3. replace numeric literals, $1-style, :name-style and @name-style parameters by ?
  4. collapse lists of placeholders, IN (?, ?, ?) and VALUES (?, ?), (?, ?), to a single item
  5. lower-case everything outside double-quoted identifiers and collapse whitespace
Two statements with the same shape differ only in literal values, which is what an N+1 loop
produces: one query for the parent rows, then one query per row with a different id.

Rule:
  FAIL n-plus-one   within one request, a shape runs more than --max-repeats times (default 5).
                    The default is a starting point, not a standard: a page of 20 parents with one
                    child query each shows as 20 repeats. Raise it only for loops you have accepted.
  WARN repeated     a shape runs 2..max-repeats times in one request (may be a small N+1, or a
                    duplicate query that a request-scoped cache or identity map would remove).

Output: first line PASS:/FAIL:, then a summary per offending request and the worst shapes.
Exit codes: 0 no FAIL, 1 at least one request over the limit, 2 invalid input (unreadable file,
bad --pattern, no statements). Deterministic: standard library only; reads the log as text and
never connects to a database.

Limits: shapes are lexical. Different SQL that does the same work (an ORM's lazy loads with
different column lists) counts as different shapes; a legitimate batch job that issues the same
statement in a loop is reported like an N+1. Requests are only as good as the ids in the log.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, OrderedDict
from pathlib import Path

TOOL = "n-plus-one"
DEFAULT_PATTERN = r"^(?:(?P<request>[^\t]+)\t)?(?P<sql>.+)$"


class InputProblem(Exception):
    pass


def normalise(sql: str) -> str:
    s = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    out, i, n = [], 0, len(s)
    while i < n:  # strings and -- comments, quote-aware
        ch = s[i]
        if ch == "'":
            j = i + 1
            while j < n:
                if s[j] == "'" and j + 1 < n and s[j + 1] == "'":
                    j += 2
                    continue
                if s[j] == "'":
                    break
                j += 1
            out.append(" ? ")
            i = j + 1
            continue
        if ch == '"':
            j = s.find('"', i + 1)
            j = n - 1 if j == -1 else j
            out.append("\x00" + s[i:j + 1] + "\x00")  # protect quoted identifiers from lower-casing
            i = j + 1
            continue
        if ch == "-" and i + 1 < n and s[i + 1] == "-":
            break
        out.append(ch)
        i += 1
    s = "".join(out).strip().rstrip(";")
    s = re.sub(r"(?<![\w.])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.])", " ? ", s)
    s = re.sub(r"\$\d+|(?<![:\w]):[A-Za-z_]\w*|@[A-Za-z_]\w*", " ? ", s)
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"\(\s*\?(?:\s*,\s*\?)*\s*\)", "(?)", s)               # IN (?, ?, ?) -> (?)
    s = re.sub(r"\(\?\)(?:\s*,\s*\(\?\))+", "(?)", s)                   # VALUES (?), (?) -> (?)
    parts = s.split("\x00")
    s = "".join(p if k % 2 else p.lower() for k, p in enumerate(parts))
    s = re.sub(r"\s*([(),=<>])\s*", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def verb(shape: str) -> str:
    m = re.match(r"\(?\s*(\w+)", shape)
    return m.group(1).upper() if m else "?"


def read(path: str) -> list[str]:
    if path == "-":
        return sys.stdin.read().splitlines()
    try:
        return Path(path).read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc


def analyse(lines: list[str], pattern: str, max_repeats: int, top: int, source: str) -> dict:
    try:
        rx = re.compile(pattern)
    except re.error as exc:
        raise InputProblem(f"--pattern is not a valid regular expression: {exc}") from exc
    if "sql" not in rx.groupindex:
        raise InputProblem("--pattern needs a named group (?P<sql>...)")
    requests: "OrderedDict[str, Counter]" = OrderedDict()
    examples: dict[str, str] = {}
    totals: Counter = Counter()
    skipped = 0
    statements = 0
    for raw in lines:
        line = raw.rstrip("\r\n")
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        m = rx.search(line)
        if not m or not (m.group("sql") or "").strip():
            skipped += 1
            continue
        req = (m.groupdict().get("request") or "-").strip() or "-"
        shape = normalise(m.group("sql"))
        if not shape:
            skipped += 1
            continue
        statements += 1
        requests.setdefault(req, Counter())[shape] += 1
        examples.setdefault(shape, " ".join(m.group("sql").split())[:200])
        totals[shape] += 1
    if statements == 0:
        raise InputProblem(f"no SQL statements found in {source}" + (f" ({skipped} lines did not match --pattern)" if skipped else ""))

    findings = []
    per_request = []
    for req in sorted(requests):
        counts = requests[req]
        worst_shape, worst = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0]
        per_request.append({"request": req, "statements": sum(counts.values()), "distinct_shapes": len(counts),
                            "worst_repeats": worst})
        for shape, count in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
            if count < 2:
                continue
            severity = "FAIL" if count > max_repeats else "WARN"
            findings.append({"severity": severity, "rule": "n-plus-one" if severity == "FAIL" else "repeated",
                             "request": req, "repeats": count, "verb": verb(shape), "shape": shape,
                             "example": examples[shape]})
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], -f["repeats"], f["request"], f["shape"]))
    failing = sorted({f["request"] for f in findings if f["severity"] == "FAIL"})
    hot = []
    for shape, total in sorted(totals.items(), key=lambda kv: (-kv[1], kv[0]))[:top]:
        in_requests = sum(1 for c in requests.values() if c.get(shape, 0) > max_repeats)
        hot.append({"shape": shape, "total": total, "requests_over_limit": in_requests})
    return {"schema_version": 1, "tool": TOOL, "ok": not failing, "source": source,
            "max_repeats": max_repeats, "statements": statements, "skipped_lines": skipped,
            "requests": len(requests), "failing_requests": failing, "per_request": per_request,
            "top_shapes": hot, "findings": findings}


def render(r: dict) -> str:
    worst = max(r["per_request"], key=lambda p: (p["worst_repeats"], p["request"]))
    if r["ok"]:
        head = (f"PASS: {r['requests']} request(s), {r['statements']} statement(s); no shape repeats more than "
                f"{r['max_repeats']}x in one request (worst {worst['worst_repeats']}x)")
    else:
        fails = [f for f in r["findings"] if f["severity"] == "FAIL"]
        head = (f"FAIL: {len(r['failing_requests'])} of {r['requests']} request(s) repeat a statement shape more than "
                f"{r['max_repeats']}x (worst {fails[0]['repeats']}x in {fails[0]['request']})")
    lines = [head]
    if r["skipped_lines"]:
        lines.append(f"skipped {r['skipped_lines']} line(s) that did not match the pattern")
    lines.append("request                      statements  shapes  worst")
    for p in r["per_request"]:
        lines.append(f"{p['request'][:28]:<28} {p['statements']:>10}  {p['distinct_shapes']:>6}  {p['worst_repeats']:>4}x")
    for f in r["findings"]:
        hint = ""
        if f["severity"] == "FAIL":
            hint = (" -> load the children for all parents in one query (WHERE ... IN (...), a join, or the ORM's "
                    "eager/batch loading)" if f["verb"] == "SELECT" else
                    " -> batch the writes (multi-row INSERT, bulk API) inside one transaction")
        lines.append(f"[{f['severity']}] {f['rule']}: {f['request']}: {f['repeats']}x {f['shape']}{hint}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("log", help="query log file, or - for standard input")
    parser.add_argument("--max-repeats", type=int, default=5,
                        help="largest accepted number of runs of one shape per request (default 5)")
    parser.add_argument("--pattern", default=DEFAULT_PATTERN,
                        help="regex with named groups sql and (optional) request")
    parser.add_argument("--top", type=int, default=5, help="how many most frequent shapes to list in --json (default 5)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.max_repeats < 1:
            raise InputProblem("--max-repeats must be at least 1")
        if args.top < 1:
            raise InputProblem("--top must be at least 1")
        report = analyse(read(args.log), args.pattern, args.max_repeats, args.top, args.log)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
