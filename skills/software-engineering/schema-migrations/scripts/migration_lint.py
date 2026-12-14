#!/usr/bin/env python3
"""Lint SQL migration files for statements that lock busy tables or break running code.

Usage:
    python3 scripts/migration_lint.py PATH [PATH ...] [--dialect postgres|mysql]
                                       [--pg-version N] [--json]

--pg-version (default 12) is the oldest PostgreSQL major version the migrations run on.

PATH is a .sql file or a directory; directories are read recursively and files are taken in
sorted path order (the order most migration tools apply them). The whole set is linted as one
run, so a table created by an earlier file counts as new in a later one.

What counts as an existing table: any table that is not created by a CREATE TABLE earlier in the
same run. Lock and rewrite rules skip new tables, because an empty table that no running code
reads yet cannot block anyone.

Suppressing a finding: put a comment directly above the statement (after the previous statement's
semicolon) naming the rule and the reason. A suppression without a reason is itself a FAIL.

    -- migration-lint: allow drop-column reason: contract step; v42 stopped reading legacy_status

Rules, PostgreSQL (--dialect postgres, the default). Sources: PostgreSQL docs for CREATE INDEX,
DROP INDEX, ALTER TABLE, Explicit Locking (13.3) and Client Connection Defaults (lock_timeout).
  FAIL create-index-blocking     CREATE INDEX without CONCURRENTLY on an existing table. A normal
                                 build takes a SHARE lock, which blocks INSERT/UPDATE/DELETE until
                                 the build ends.
  FAIL drop-index-blocking       DROP INDEX without CONCURRENTLY: takes ACCESS EXCLUSIVE on the
                                 table, blocking reads and writes.
  FAIL concurrently-in-transaction  CREATE/DROP INDEX CONCURRENTLY after an explicit BEGIN or START
                                 TRANSACTION in the same file: the server refuses it inside a
                                 transaction block.
  FAIL add-column-rewrite        ADD COLUMN whose default forces a table and index rewrite under
                                 ACCESS EXCLUSIVE: a volatile function default (clock_timestamp(),
                                 random(), gen_random_uuid(), uuid_generate_v4(), nextval()),
                                 serial types, identity columns and stored generated columns. With
                                 --pg-version below 11, any non-null default (11 added the fast
                                 default for constant defaults).
  WARN add-column-default-unknown  ADD COLUMN with a function-call default the tool cannot classify;
                                 check the function's volatility (pg_proc.provolatile).
  FAIL add-column-not-null       ADD COLUMN ... NOT NULL without DEFAULT on an existing table: fails
                                 when the table has rows.
  FAIL set-not-null              ALTER COLUMN ... SET NOT NULL scans the whole table under ACCESS
                                 EXCLUSIVE, unless a valid CHECK (col IS NOT NULL) exists (honoured
                                 from PostgreSQL 12). Passes when the run earlier adds that CHECK and
                                 validates it and --pg-version is 12 or later.
  FAIL constraint-not-valid      ADD FOREIGN KEY or CHECK without NOT VALID on an existing table:
                                 the validating scan runs while the lock is held. Add NOT VALID,
                                 then VALIDATE CONSTRAINT (SHARE UPDATE EXCLUSIVE) separately.
  WARN validate-same-file        ADD ... NOT VALID and VALIDATE of the same constraint in one file:
                                 if the tool runs the file in one transaction, the first lock is
                                 held through validation.
  FAIL add-unique-blocking       ADD PRIMARY KEY / UNIQUE without USING INDEX on an existing table
                                 builds the index under ACCESS EXCLUSIVE. Build it with CREATE
                                 UNIQUE INDEX CONCURRENTLY, then ADD CONSTRAINT ... USING INDEX.
  FAIL alter-column-type         ALTER COLUMN ... TYPE normally rewrites the table and its indexes.
  WARN alter-column-type-maybe   ... TYPE text or TYPE varchar without a length: no rewrite when the
                                 old type is binary coercible (e.g. varchar to text); confirm.
  FAIL lock-timeout              a statement that locks an existing table runs before any
                                 SET [LOCAL] lock_timeout in the file. lock_timeout defaults to 0
                                 (wait forever); while the DDL waits, requests behind it wait too.
Rules, MySQL 8 InnoDB (--dialect mysql). Source: MySQL 8.0 Reference Manual, 17.12.1 Online DDL
Operations and 17.12.2 Online DDL Performance and Concurrency.
  FAIL modify-column             MODIFY/CHANGE COLUMN that may change the data type: type changes
                                 are ALGORITHM=COPY only and do not permit concurrent DML. Passes
                                 when the statement says ALGORITHM=INPLACE or INSTANT (the server
                                 then refuses instead of copying).
  FAIL add-foreign-key-copy      ADD FOREIGN KEY: INPLACE only when foreign_key_checks is disabled,
                                 otherwise COPY. Passes (with a WARN) after SET foreign_key_checks=0.
  FAIL blocking-algorithm        ALGORITHM=COPY, LOCK=SHARED or LOCK=EXCLUSIVE on an existing table.
  WARN explicit-algorithm        ALTER TABLE / CREATE INDEX on an existing table without
                                 ALGORITHM=INSTANT or both ALGORITHM= and LOCK=: name them so the
                                 server errors instead of silently taking a stronger lock.
  WARN add-column-not-null       ADD COLUMN ... NOT NULL without DEFAULT: existing rows get a value
                                 you did not choose.
  WARN lock-timeout              DDL on an existing table before any SET [SESSION] lock_wait_timeout:
                                 a pending exclusive metadata lock blocks later transactions.
Rules, both dialects (compatibility with code that is already running):
  FAIL rename-column / rename-table  old code still uses the old name. Use expand/contract.
  FAIL drop-column / drop-table      old code may still read or write it. Drop only in the contract
                                     step, after no deployed version uses it (suppress with reason).
  WARN unbatched-backfill        UPDATE or DELETE on an existing table inside a migration: one long
                                 transaction holding row locks. Backfill in batches outside it.

Limits (read as text; nothing is executed): one statement per semicolon; procedural bodies and
MySQL DELIMITER blocks are not parsed; the tool cannot see table sizes, current column types,
implicit transactions added by your migration framework, or ORM-generated SQL that is not in the
files. Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input. Deterministic: standard
library only; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "migration-lint"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", ".venv", "__pycache__"}
VOLATILE_FUNCS = {"clock_timestamp", "random", "gen_random_uuid", "uuid_generate_v1", "uuid_generate_v4",
                  "nextval", "timeofday"}
# STABLE functions (same value within a statement): evaluated once, no rewrite.
STABLE_FUNCS = {"now", "current_timestamp", "current_date", "localtimestamp", "transaction_timestamp",
                "statement_timestamp", "current_time", "localtime"}
SUPPRESS_RE = re.compile(r"migration-lint:\s*allow\s+([a-z0-9,\s-]+?)(?:\s+reason:\s*(.*))?$", re.I)


class InputProblem(Exception):
    pass


# ---------------------------------------------------------------- splitting
def split_statements(text: str, path: str, dialect: str) -> list[dict]:
    """Split SQL text into statements, keeping the line of each statement and the comments
    written between the previous statement and this one (for suppressions)."""
    statements, buf, comments = [], [], []
    i, n, line, start_line = 0, len(text), 1, None
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if ch == "-" and nxt == "-" or (dialect == "mysql" and ch == "#"):
            end = text.find("\n", i)
            end = n if end == -1 else end
            comments.append(text[i:end])
            i = end
            continue
        if ch == "/" and nxt == "*":
            end = text.find("*/", i + 2)
            if end == -1:
                raise InputProblem(f"{path}:{line}: unterminated /* comment")
            body = text[i:end + 2]
            comments.append(body)
            line += body.count("\n")
            i = end + 2
            continue
        if ch in "'\"`" or (ch == "$" and dialect == "postgres" and re.match(r"\$[A-Za-z_]*\$", text[i:])):
            if ch == "$":
                tag = re.match(r"\$[A-Za-z_]*\$", text[i:]).group(0)
                end = text.find(tag, i + len(tag))
                if end == -1:
                    raise InputProblem(f"{path}:{line}: unterminated dollar-quoted string {tag}")
                end += len(tag)
            else:
                j = i + 1
                while True:
                    j = text.find(ch, j)
                    if j == -1:
                        raise InputProblem(f"{path}:{line}: unterminated {ch} quote")
                    if j + 1 < n and text[j + 1] == ch:  # doubled quote escapes itself
                        j += 2
                        continue
                    if ch == "'" and dialect == "mysql" and text[j - 1] == "\\" and text[j - 2] != "\\":
                        j += 1
                        continue
                    break
                end = j + 1
            if start_line is None:
                start_line = line
            chunk = text[i:end]
            buf.append(chunk)
            line += chunk.count("\n")
            i = end
            continue
        if ch == ";":
            sql = " ".join("".join(buf).split())
            if sql:
                statements.append({"file": path, "line": start_line, "sql": sql, "comments": comments})
            buf, comments, start_line = [], [], None
            i += 1
            continue
        if ch == "\n":
            line += 1
        elif not ch.isspace() and start_line is None:
            start_line = line
        buf.append(ch)
        i += 1
    sql = " ".join("".join(buf).split())
    if sql:
        statements.append({"file": path, "line": start_line, "sql": sql, "comments": comments})
    return statements


def split_top_level(s: str, sep: str = ",") -> list[str]:
    parts, depth, cur, quote = [], 0, [], None
    for ch in s:
        if quote:
            cur.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in "'\"`":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif ch == sep and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
            continue
        cur.append(ch)
    if "".join(cur).strip():
        parts.append("".join(cur).strip())
    return parts


IDENT = r'(?:"[^"]+"|`[^`]+`|[A-Za-z_][\w$]*)'
QNAME = rf"({IDENT}(?:\s*\.\s*{IDENT})*)"


def table_key(name: str) -> str:
    """Last identifier of a possibly qualified name, unquoted; lower-cased unless quoted."""
    last = re.findall(IDENT, name)[-1]
    return last[1:-1] if last[0] in "\"`" else last.lower()


def ident(name: str) -> str:
    return name[1:-1] if name and name[0] in "\"`" else name.lower()


# ---------------------------------------------------------------- analysis
class Linter:
    def __init__(self, dialect: str, pg_version: int):
        self.dialect = dialect
        self.pg_version = pg_version
        self.findings: list[dict] = []
        self.new_tables: set[str] = set()
        self.not_null_checks: dict[tuple[str, str], str] = {}  # (table, column) -> constraint name
        self.validated: set[tuple[str, str]] = set()           # (table, constraint)
        self.file_state: dict = {}

    def add(self, stmt: dict, severity: str, rule: str, message: str) -> None:
        self.findings.append({"severity": severity, "rule": rule, "file": stmt["file"],
                              "line": stmt["line"], "message": message, "statement": stmt["sql"][:160]})

    def start_file(self) -> None:
        self.file_state = {"in_txn": False, "timeout_set": False, "fk_checks_off": False,
                           "not_valid": set(), "validated": set()}

    def locks_existing(self, stmt: dict, table: str) -> None:
        """Record that a statement takes a table lock on an existing table (timeout rule)."""
        if self.file_state["timeout_set"]:
            return
        if self.dialect == "postgres":
            self.add(stmt, "FAIL", "lock-timeout",
                     f"locks existing table {table} before any SET lock_timeout in this file; "
                     "a blocked DDL waits forever (default 0) and queues every request behind it. "
                     "Start the file with SET lock_timeout = '2s' (or SET LOCAL inside a transaction) and retry on timeout")
        else:
            self.add(stmt, "WARN", "lock-timeout",
                     f"DDL on existing table {table} before any SET SESSION lock_wait_timeout; a pending exclusive "
                     "metadata lock blocks later transactions on the table while it waits")
        self.file_state["timeout_set"] = True  # report once per file

    def lint(self, stmt: dict) -> None:
        sql = stmt["sql"]
        up = sql.upper()
        fs = self.file_state
        if re.match(r"^(BEGIN|START\s+TRANSACTION)\b", up):
            fs["in_txn"] = True
            return
        if re.match(r"^(COMMIT|END|ROLLBACK)\b", up):
            fs["in_txn"] = False
            return
        if re.match(r"^SET\s+(SESSION\s+|LOCAL\s+)?LOCK_TIMEOUT\b", up) and self.dialect == "postgres":
            fs["timeout_set"] = True
            return
        if re.match(r"^SET\s+(SESSION\s+|@@SESSION\.)?LOCK_WAIT_TIMEOUT\b", up) and self.dialect == "mysql":
            fs["timeout_set"] = True
            return
        if self.dialect == "mysql" and re.match(r"^SET\s+(SESSION\s+|@@SESSION\.)?FOREIGN_KEY_CHECKS\s*=\s*(0|OFF)\b", up):
            fs["fk_checks_off"] = True
            return
        m = re.match(rf"^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{QNAME}", sql, re.I)
        if m:
            self.new_tables.add(table_key(m.group(1)))
            return
        m = re.match(rf"^CREATE\s+(UNIQUE\s+)?(?:FULLTEXT\s+|SPATIAL\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:{IDENT}\s+)?ON\s+(?:ONLY\s+)?{QNAME}", sql, re.I)
        if m:
            self.create_index(stmt, m.group(3), bool(m.group(2)))
            return
        m = re.match(rf"^DROP\s+INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?{QNAME}(?:\s+ON\s+{QNAME})?", sql, re.I)
        if m:
            self.drop_index(stmt, bool(m.group(1)), m.group(3))
            return
        m = re.match(rf"^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+)$", sql, re.I)
        if m:
            for name in split_top_level(re.sub(r"\s+(CASCADE|RESTRICT)\s*$", "", m.group(1), flags=re.I)):
                key = table_key(name)
                if key in self.new_tables:
                    continue
                self.add(stmt, "FAIL", "drop-table",
                         f"drops table {key}; deployed code that still reads or writes it fails. Drop it only in the "
                         "contract step, after no running version uses it")
            return
        m = re.match(rf"^RENAME\s+TABLE\s+(.+)$", sql, re.I)
        if m:
            for pair in split_top_level(m.group(1)):
                src = re.split(r"\s+TO\s+", pair, flags=re.I)[0]
                if table_key(src) not in self.new_tables:
                    self.add(stmt, "FAIL", "rename-table",
                             f"renames table {table_key(src)}; running code still uses the old name. Expand/contract: "
                             "create the new table (or a view), dual-write, migrate readers, then drop the old one")
            return
        m = re.match(rf"^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?{QNAME}\s+(.*)$", sql, re.I | re.S)
        if m:
            self.alter_table(stmt, table_key(m.group(1)), m.group(2))
            return
        m = re.match(rf"^(UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?{QNAME}", sql, re.I)
        if m and table_key(m.group(2)) not in self.new_tables:
            verb = m.group(1).split()[0].upper()
            self.add(stmt, "WARN", "unbatched-backfill",
                     f"{verb} on existing table {table_key(m.group(2))} inside a migration runs as one transaction and "
                     "holds row locks until it ends; backfill in bounded batches from a job, outside the schema change")

    # ---- statements
    def create_index(self, stmt: dict, table_raw: str, concurrently: bool) -> None:
        table = table_key(table_raw)
        fs = self.file_state
        if self.dialect == "postgres":
            if concurrently and fs["in_txn"]:
                self.add(stmt, "FAIL", "concurrently-in-transaction",
                         "CREATE INDEX CONCURRENTLY cannot run inside a transaction block; run it in its own "
                         "non-transactional migration")
            if table in self.new_tables:
                return
            if not concurrently:
                self.add(stmt, "FAIL", "create-index-blocking",
                         f"CREATE INDEX on existing table {table} without CONCURRENTLY takes a SHARE lock and blocks "
                         "INSERT/UPDATE/DELETE for the whole build; use CREATE INDEX CONCURRENTLY "
                         "(and drop the INVALID index if it fails)")
                self.locks_existing(stmt, table)
        else:
            if table in self.new_tables:
                return
            self.mysql_algorithm(stmt, table, stmt["sql"])
            self.locks_existing(stmt, table)

    def drop_index(self, stmt: dict, concurrently: bool, on_table: str | None) -> None:
        fs = self.file_state
        if self.dialect == "postgres":
            if concurrently and fs["in_txn"]:
                self.add(stmt, "FAIL", "concurrently-in-transaction",
                         "DROP INDEX CONCURRENTLY cannot run inside a transaction block")
            if not concurrently:
                self.add(stmt, "FAIL", "drop-index-blocking",
                         "DROP INDEX without CONCURRENTLY takes ACCESS EXCLUSIVE on the table and blocks reads and "
                         "writes; use DROP INDEX CONCURRENTLY (one index per statement, no CASCADE)")
                self.locks_existing(stmt, "(the index's table)")
        elif on_table and table_key(on_table) not in self.new_tables:
            self.mysql_algorithm(stmt, table_key(on_table), stmt["sql"])
            self.locks_existing(stmt, table_key(on_table))

    def mysql_algorithm(self, stmt: dict, table: str, clause_text: str) -> None:
        alg = re.search(r"\bALGORITHM(?:\s*=\s*|\s+)(DEFAULT|INSTANT|INPLACE|COPY)\b", clause_text, re.I)
        lock = re.search(r"\bLOCK(?:\s*=\s*|\s+)(DEFAULT|NONE|SHARED|EXCLUSIVE)\b", clause_text, re.I)
        if alg and alg.group(1).upper() == "COPY" or lock and lock.group(1).upper() in {"SHARED", "EXCLUSIVE"}:
            what = []
            if alg and alg.group(1).upper() == "COPY":
                what.append("ALGORITHM=COPY copies the table and blocks concurrent DML")
            if lock and lock.group(1).upper() in {"SHARED", "EXCLUSIVE"}:
                what.append(f"LOCK={lock.group(1).upper()} blocks " + ("DML" if lock.group(1).upper() == "SHARED" else "queries and DML"))
            self.add(stmt, "FAIL", "blocking-algorithm", f"on existing table {table}: " + "; ".join(what))
        elif not (alg and (lock or alg.group(1).upper() == "INSTANT")):
            self.add(stmt, "WARN", "explicit-algorithm",
                     f"on existing table {table} without ALGORITHM=INSTANT or both ALGORITHM= and LOCK=; add ALGORITHM=INSTANT or "
                     "ALGORITHM=INPLACE, LOCK=NONE so MySQL refuses the change instead of taking a stronger lock")

    def alter_table(self, stmt: dict, table: str, rest: str) -> None:
        new = table in self.new_tables
        fs = self.file_state
        actions = split_top_level(rest)
        locked = False
        if self.dialect == "mysql" and not new:
            self.mysql_algorithm(stmt, table, rest)
        for action in actions:
            a = action.strip()
            au = a.upper()
            if self.dialect == "mysql" and re.match(r"^(ALGORITHM|LOCK)\b", au):
                continue
            # RENAME
            m = re.match(rf"^RENAME\s+(?:COLUMN\s+)?({IDENT})\s+TO\s+({IDENT})$", a, re.I)
            if m and not re.match(r"^RENAME\s+(TO|AS)\b", au) and not re.match(r"^RENAME\s+(CONSTRAINT|INDEX|KEY)\b", au):
                if not new:
                    self.add(stmt, "FAIL", "rename-column",
                             f"renames {table}.{ident(m.group(1))} to {ident(m.group(2))}; running code still uses the "
                             "old name. Expand/contract: add the new column, dual-write, backfill, move readers, drop the old one")
                    locked = True
                continue
            if re.match(r"^RENAME\s+(TO|AS)\b", au) or (re.match(r"^RENAME\s+", au) and self.dialect == "mysql"
                                                        and not re.match(r"^RENAME\s+(COLUMN|INDEX|KEY)\b", au)):
                if not new:
                    self.add(stmt, "FAIL", "rename-table",
                             f"renames table {table}; running code still uses the old name. Expand/contract instead")
                    locked = True
                continue
            # DROP COLUMN
            m = re.match(rf"^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?({IDENT})", a, re.I)
            if m and not re.match(r"^DROP\s+(CONSTRAINT|INDEX|KEY|PRIMARY|FOREIGN|CHECK|DEFAULT|NOT)\b", au):
                if not new:
                    self.add(stmt, "FAIL", "drop-column",
                             f"drops {table}.{ident(m.group(1))}; deployed code that still selects or writes it fails. "
                             "Drop only in the contract step, after no running version references it")
                    locked = True
                continue
            # ADD COLUMN (both dialects)
            m = re.match(rf"^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?({IDENT})\s+(.+)$", a, re.I | re.S)
            if m and not re.match(r"^ADD\s+(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|INDEX|KEY|FULLTEXT|SPATIAL|EXCLUDE)\b", au):
                if not new:
                    self.add_column(stmt, table, ident(m.group(1)), m.group(2))
                    locked = True
                continue
            # MySQL MODIFY / CHANGE
            m = re.match(rf"^(MODIFY|CHANGE)\s+(?:COLUMN\s+)?({IDENT})(?:\s+({IDENT}))?", a, re.I)
            if m and self.dialect == "mysql":
                if new:
                    continue
                if m.group(1).upper() == "CHANGE" and m.group(3) and ident(m.group(2)) != ident(m.group(3)):
                    self.add(stmt, "FAIL", "rename-column",
                             f"CHANGE renames {table}.{ident(m.group(2))} to {ident(m.group(3))}; running code still uses "
                             "the old name. Expand/contract instead")
                alg = re.search(r"\bALGORITHM(?:\s*=\s*|\s+)(INPLACE|INSTANT)\b", rest, re.I)
                if not alg:
                    self.add(stmt, "FAIL", "modify-column",
                             f"{m.group(1).upper()} on {table}.{ident(m.group(2))} may change the data type, which MySQL "
                             "does only with ALGORITHM=COPY and no concurrent DML. If only extending VARCHAR within "
                             "the same length-byte range, say ALGORITHM=INPLACE, LOCK=NONE so the server enforces it")
                locked = True
                continue
            # Postgres ALTER COLUMN
            m = re.match(rf"^ALTER\s+(?:COLUMN\s+)?({IDENT})\s+(.*)$", a, re.I | re.S)
            if m and self.dialect == "postgres":
                col, op = ident(m.group(1)), m.group(2).strip()
                opu = op.upper()
                if new:
                    continue
                tm = re.match(r"^(?:SET\s+DATA\s+)?TYPE\s+(.+)$", op, re.I | re.S)
                if tm:
                    target = tm.group(1).split()[0].lower()
                    if target in {"text", "varchar", "character"} and not re.match(r"^\S+\s*\(", tm.group(1)) \
                            and not re.search(r"\bUSING\b", opu):
                        self.add(stmt, "WARN", "alter-column-type-maybe",
                                 f"{table}.{col} TYPE {target}: no rewrite only if the old type is binary coercible "
                                 "(for example varchar to text); otherwise the table and indexes are rewritten")
                    else:
                        self.add(stmt, "FAIL", "alter-column-type",
                                 f"changing the type of {table}.{col} normally rewrites the table and its indexes under "
                                 "ACCESS EXCLUSIVE; add a new column, backfill in batches, switch readers, drop the old one")
                    locked = True
                elif re.match(r"^SET\s+NOT\s+NULL$", opu):
                    key = (table, col)
                    cname = self.not_null_checks.get(key)
                    if cname and (table, cname) in self.validated and self.pg_version >= 12:
                        pass
                    elif cname and (table, cname) in self.validated:
                        self.add(stmt, "FAIL", "set-not-null",
                                 f"SET NOT NULL on {table}.{col}: before PostgreSQL 12 it scans the whole table under "
                                 f"ACCESS EXCLUSIVE even with a validated CHECK (--pg-version {self.pg_version}); keep the "
                                 "CHECK constraint instead, or upgrade first")
                    else:
                        self.add(stmt, "FAIL", "set-not-null",
                                 f"SET NOT NULL on {table}.{col} scans the whole table under ACCESS EXCLUSIVE; first ADD "
                                 f"CONSTRAINT ... CHECK ({col} IS NOT NULL) NOT VALID, then VALIDATE CONSTRAINT, then SET NOT NULL")
                    locked = True
                else:
                    locked = True  # SET DEFAULT, DROP NOT NULL, SET STATISTICS ...: brief, but still a lock
                continue
            # VALIDATE CONSTRAINT (postgres)
            m = re.match(rf"^VALIDATE\s+CONSTRAINT\s+({IDENT})", a, re.I)
            if m:
                cname = ident(m.group(1))
                self.validated.add((table, cname))
                if (table, cname) in fs["not_valid"]:
                    self.add(stmt, "WARN", "validate-same-file",
                             f"constraint {cname} is added NOT VALID and validated in the same file; if the file runs in one "
                             "transaction, the ADD lock is held through validation. Validate in a later migration")
                continue  # SHARE UPDATE EXCLUSIVE: does not block reads or writes
            # ADD constraint forms
            if re.match(r"^ADD\b", au):
                locked = True
                if new:
                    continue
                cm = re.match(rf"^ADD\s+(?:CONSTRAINT\s+({IDENT})\s+)?(.*)$", a, re.I | re.S)
                cname = ident(cm.group(1)) if cm.group(1) else None
                body = cm.group(2)
                bu = body.upper()
                not_valid = bool(re.search(r"\bNOT\s+VALID\s*$", bu))
                if bu.startswith("FOREIGN KEY"):
                    if self.dialect == "postgres" and not not_valid:
                        self.add(stmt, "FAIL", "constraint-not-valid",
                                 f"ADD FOREIGN KEY on {table} without NOT VALID scans the table while holding SHARE ROW "
                                 "EXCLUSIVE on both tables (blocks writes); add it NOT VALID, then VALIDATE CONSTRAINT")
                    elif self.dialect == "mysql":
                        if fs["fk_checks_off"]:
                            self.add(stmt, "WARN", "add-foreign-key-copy",
                                     f"foreign_key_checks=0 lets ADD FOREIGN KEY on {table} run INPLACE, but existing rows "
                                     "are not checked; verify orphans with a query first")
                        else:
                            self.add(stmt, "FAIL", "add-foreign-key-copy",
                                     f"ADD FOREIGN KEY on {table} with foreign_key_checks enabled supports only ALGORITHM=COPY")
                elif bu.startswith("CHECK"):
                    if self.dialect == "postgres":
                        nn = re.match(rf"^CHECK\s*\(\s*({IDENT})\s+IS\s+NOT\s+NULL\s*\)", body, re.I)
                        if nn and cname:
                            self.not_null_checks[(table, ident(nn.group(1)))] = cname
                        if not_valid and cname:
                            fs["not_valid"].add((table, cname))
                        if not not_valid:
                            self.add(stmt, "FAIL", "constraint-not-valid",
                                     f"ADD CHECK on {table} without NOT VALID scans the table under ACCESS EXCLUSIVE; add it "
                                     "NOT VALID, then VALIDATE CONSTRAINT")
                        elif cname and nn:
                            pass
                elif re.match(r"^(PRIMARY\s+KEY|UNIQUE)\b", bu) and self.dialect == "postgres":
                    if not re.search(r"\bUSING\s+INDEX\s+" + IDENT, body, re.I) or re.search(r"USING\s+INDEX\s+TABLESPACE", bu):
                        self.add(stmt, "FAIL", "add-unique-blocking",
                                 f"ADD {bu.split('(')[0].strip()} on {table} builds its index under ACCESS EXCLUSIVE; "
                                 "CREATE UNIQUE INDEX CONCURRENTLY first, then ADD CONSTRAINT ... USING INDEX")
                elif self.dialect == "postgres" and not_valid and cname:
                    fs["not_valid"].add((table, cname))
                continue
            locked = True
        if locked and not new:
            self.locks_existing(stmt, table)

    def add_column(self, stmt: dict, table: str, col: str, spec: str) -> None:
        su = spec.upper()
        dm = re.search(r"\bDEFAULT\s+(.+?)(?=\s+(?:NOT\s+NULL|NULL|CONSTRAINT|CHECK|REFERENCES|UNIQUE|PRIMARY|GENERATED|COLLATE)\b|$)",
                       spec, re.I | re.S)
        default = dm.group(1).strip() if dm else None
        not_null = bool(re.search(r"\bNOT\s+NULL\b", su))
        if self.dialect == "postgres":
            first_type = spec.split()[0].lower()
            reason = None
            if first_type in {"serial", "bigserial", "smallserial", "serial2", "serial4", "serial8"}:
                reason = f"type {first_type} adds a nextval() default, which is volatile"
            elif re.search(r"\bGENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b", su):
                reason = "identity columns rewrite the table"
            elif re.search(r"\bGENERATED\s+ALWAYS\s+AS\s*\(.*\)\s*STORED\b", su):
                reason = "stored generated columns rewrite the table"
            elif default is not None and default.upper() != "NULL":
                funcs = [f.lower() for f in re.findall(r"([A-Za-z_][\w]*)\s*\(", default)]
                bare = default.lower().strip()
                volatile = [f for f in funcs if f in VOLATILE_FUNCS]
                if volatile:
                    reason = f"default {volatile[0]}() is volatile"
                elif self.pg_version < 11:
                    reason = f"before PostgreSQL 11 any non-null default rewrites the table (--pg-version {self.pg_version})"
                else:
                    unknown = [f for f in funcs if f not in STABLE_FUNCS and f not in VOLATILE_FUNCS]
                    if unknown and bare not in STABLE_FUNCS:
                        self.add(stmt, "WARN", "add-column-default-unknown",
                                 f"{table}.{col} DEFAULT {default}: a volatile function rewrites the table; check "
                                 f"pg_proc.provolatile for {', '.join(sorted(set(unknown)))}")
            if reason:
                self.add(stmt, "FAIL", "add-column-rewrite",
                         f"ADD COLUMN {table}.{col}: {reason}; the whole table and its indexes are rewritten under ACCESS "
                         "EXCLUSIVE. Add the column nullable with no default (or a constant default), then backfill in batches")
            if not_null and default is None and "GENERATED" not in su and first_type not in {"serial", "bigserial", "smallserial", "serial2", "serial4", "serial8"}:
                self.add(stmt, "FAIL", "add-column-not-null",
                         f"ADD COLUMN {table}.{col} NOT NULL without DEFAULT fails on a table that has rows; add it "
                         "nullable (or with a constant default), backfill, then enforce NOT NULL")
        else:
            if not_null and default is None and "AUTO_INCREMENT" not in su and "GENERATED" not in su:
                self.add(stmt, "WARN", "add-column-not-null",
                         f"ADD COLUMN {table}.{col} NOT NULL without DEFAULT: existing rows get a value you did not "
                         "choose; give an explicit DEFAULT or add it nullable and backfill")


def apply_suppressions(statements: list[dict], findings: list[dict]) -> list[dict]:
    allow: dict[tuple[str, int], dict[str, str | None]] = {}
    for stmt in statements:
        rules: dict[str, str | None] = {}
        for comment in stmt["comments"]:
            text = comment.strip().lstrip("-#/* ").rstrip("*/ ").strip()
            m = SUPPRESS_RE.search(text)
            if m:
                reason = (m.group(2) or "").strip() or None
                for rule in re.split(r"[,\s]+", m.group(1).strip()):
                    if rule:
                        rules[rule.lower()] = reason
        if rules:
            allow[(stmt["file"], stmt["line"])] = rules
    out = []
    for f in findings:
        rules = allow.get((f["file"], f["line"]), {})
        if f["rule"] in rules:
            if rules[f["rule"]]:
                out.append({**f, "severity": "ALLOW", "message": f"{f['message']} [allowed: {rules[f['rule']]}]"})
            else:
                out.append({**f, "severity": "FAIL", "rule": "suppression-without-reason",
                            "message": f"allow {f['rule']} needs 'reason: ...' explaining why it is safe"})
        else:
            out.append(f)
    return out


def collect(paths: list[Path]) -> list[Path]:
    files: list[Path] = []
    for p in paths:
        if p.is_dir():
            for f in sorted(p.rglob("*.sql")):
                if not any(part in SKIP_DIRS for part in f.relative_to(p).parts):
                    files.append(f)
        elif p.is_file():
            files.append(p)
        else:
            raise InputProblem(f"{p} does not exist")
    if not files:
        raise InputProblem("no .sql files found")
    return files


def run(paths: list[Path], dialect: str, pg_version: int) -> dict:
    linter = Linter(dialect, pg_version)
    all_statements = []
    files = collect(paths)
    for f in files:
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            raise InputProblem(f"cannot read {f}: {exc}") from exc
        statements = split_statements(text, f.as_posix(), dialect)
        linter.start_file()
        for stmt in statements:
            linter.lint(stmt)
        all_statements.extend(statements)
    findings = apply_suppressions(all_statements, linter.findings)
    order = {"FAIL": 0, "WARN": 1, "ALLOW": 2}
    findings.sort(key=lambda x: (order[x["severity"]], x["file"], x["line"], x["rule"]))
    fails = sum(1 for x in findings if x["severity"] == "FAIL")
    return {"schema_version": 1, "tool": TOOL, "ok": fails == 0, "dialect": dialect,
            "pg_version": pg_version if dialect == "postgres" else None,
            "files": [f.as_posix() for f in files], "statements": len(all_statements),
            "new_tables": sorted(linter.new_tables),
            "counts": {s: sum(1 for x in findings if x["severity"] == s) for s in ("FAIL", "WARN", "ALLOW")},
            "findings": findings}


def render(r: dict) -> str:
    c = r["counts"]
    verdict = "PASS" if r["ok"] else "FAIL"
    lines = [f"{verdict}: {len(r['files'])} file(s), {r['statements']} statement(s), {r['dialect']}: "
             f"{c['FAIL']} fail, {c['WARN']} warn, {c['ALLOW']} allowed"]
    if r["new_tables"]:
        lines.append("new tables (lock rules skipped): " + ", ".join(r["new_tables"]))
    for f in r["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['file']}:{f['line']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="+", type=Path, help=".sql files or directories")
    parser.add_argument("--dialect", choices=["postgres", "mysql"], default="postgres")
    parser.add_argument("--pg-version", type=int, default=12,
                        help="oldest PostgreSQL major version you run (default 12); 11 added rewrite-free constant "
                             "defaults, 12 let SET NOT NULL use a validated CHECK instead of a scan")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.pg_version < 9:
            raise InputProblem("--pg-version must be 9 or later")
        report = run(args.paths, args.dialect, args.pg_version)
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
