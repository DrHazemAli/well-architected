#!/usr/bin/env python3
"""Validate JSON-lines logs: required fields, RFC 3339 timestamps, levels, W3C trace ids, and PII.

Usage:
    python3 scripts/log_schema.py LOGS.jsonl [--require FIELD ...] [--levels LIST] [--require-trace]
                                  [--max-findings N] [--json]

Input: one JSON object per line (blank lines are skipped). Defaults expect the field names
timestamp, level, message, trace_id and span_id; --require adds more required fields (dotted paths
such as service.name reach into nested objects).

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL json           a line is not a JSON object.
  FAIL required       a required field (timestamp, level, message, plus --require) is missing or empty.
  FAIL timestamp      timestamp is not an RFC 3339 date-time (section 5.6): full-date "T" full-time,
                      seconds required, optional fraction, offset "Z" or +hh:mm/-hh:mm; "t" and "z" may be
                      lower case. Month 01-12, day valid for the month and year, hour 00-23,
                      minute 00-59, second 00-60 (60 only for leap seconds; not checked against the
                      leap-second table). A space instead of "T" is rejected.
  FAIL level          level is not one of --levels (default: the six OpenTelemetry severity short names
                      trace, debug, info, warn, error, fatal; compared case-insensitively).
  FAIL trace-id       trace_id is not 32 lower-case hex digits, or is all zeros (W3C Trace Context:
                      trace-id = 32HEXDIGLC, all zeroes forbidden).
  FAIL span-id        span_id is not 16 lower-case hex digits, or is all zeros (W3C parent-id =
                      16HEXDIGLC, all zeroes forbidden).
  FAIL missing-trace  with --require-trace, a line has no trace_id.
  FAIL pii-credential a field name suggests a credential (password, passwd, secret, token, api_key,
                      apikey, authorization, cookie, set-cookie, private_key) and has a non-empty value,
                      or any string value starts with "Bearer " or "Basic ".
  FAIL pii-value      any string value is an e-mail address, or a 13-19 digit number (spaces or dashes
                      allowed) that passes the Luhn check, as payment card numbers do.
  WARN span-without-trace  span_id without trace_id (OpenTelemetry: if SpanId is present TraceId
                      SHOULD be present).
  WARN pii-name       a field name suggests personal data (email, phone, ssn, address, birth, dob,
                      first_name, last_name, full_name, ip, ip_address, client_ip).

Values are never printed; findings name the line number and the field path only. The summary
counts every finding; --max-findings (default 50) limits how many are listed.
Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input (unreadable or empty file).
Standard library only. Deterministic.
"""
from __future__ import annotations

import argparse
import calendar
import json
import re
import sys
from pathlib import Path

TOOL = "log-schema"
DEFAULT_LEVELS = "trace,debug,info,warn,error,fatal"
RFC3339_RE = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-](\d{2}):(\d{2}))$")
TRACE_RE = re.compile(r"^[0-9a-f]{32}$")
SPAN_RE = re.compile(r"^[0-9a-f]{16}$")
CREDENTIAL_NAMES = {"password", "passwd", "secret", "token", "api_key", "apikey", "authorization", "cookie",
                    "set-cookie", "set_cookie", "private_key", "access_token", "refresh_token", "client_secret"}
PERSONAL_NAMES = {"email", "e_mail", "phone", "phone_number", "ssn", "address", "street", "birth", "birthdate",
                  "date_of_birth", "dob", "first_name", "last_name", "full_name", "ip", "ip_address", "client_ip"}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")
CARD_RE = re.compile(r"^\d(?:[ -]?\d){12,18}$")


class InputProblem(Exception):
    pass


def rfc3339(text: str) -> bool:
    m = RFC3339_RE.match(text)
    if not m:
        return False
    year, month, day, hour, minute, second = (int(m.group(i)) for i in range(1, 7))
    if not 1 <= month <= 12 or hour > 23 or minute > 59 or second > 60:
        return False
    if not 1 <= day <= calendar.monthrange(year, month)[1]:
        return False
    if m.group(9) is not None and (int(m.group(9)) > 23 or int(m.group(10)) > 59):
        return False
    return True


def luhn(digits: str) -> bool:
    total = 0
    for index, ch in enumerate(reversed(digits)):
        value = int(ch)
        if index % 2 == 1:
            value *= 2
            if value > 9:
                value -= 9
        total += value
    return total % 10 == 0


def walk(value, path: str):
    """Yield (path, key, value) for every leaf, with dotted paths and [i] for list items."""
    if isinstance(value, dict):
        for key in sorted(value):
            child = f"{path}.{key}" if path else str(key)
            if isinstance(value[key], (dict, list)):
                yield from walk(value[key], child)
            yield child, str(key), value[key]
    elif isinstance(value, list):
        for index, item in enumerate(value):
            child = f"{path}[{index}]"
            if isinstance(item, (dict, list)):
                yield from walk(item, child)
            else:
                yield child, "", item


def get_path(obj: dict, dotted: str):
    current = obj
    for part in dotted.split("."):
        if not isinstance(current, dict) or part not in current:
            return None
        current = current[part]
    return current


def empty(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def analyse(lines: list[str], required: list[str], levels: set[str], require_trace: bool) -> dict:
    findings: list[dict] = []

    def add(severity: str, rule: str, line: int, field: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "line": line, "field": field, "message": message})

    checked = 0
    for number, raw in enumerate(lines, 1):
        if not raw.strip():
            continue
        checked += 1
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError:
            add("FAIL", "json", number, "-", "not valid JSON")
            continue
        if not isinstance(obj, dict):
            add("FAIL", "json", number, "-", "not a JSON object")
            continue
        for field in required:
            if empty(get_path(obj, field)):
                add("FAIL", "required", number, field, "missing or empty")
        ts = obj.get("timestamp")
        if not empty(ts) and not (isinstance(ts, str) and rfc3339(ts)):
            add("FAIL", "timestamp", number, "timestamp", "not an RFC 3339 date-time with an offset "
                "(for example 2026-03-09T04:15:02.125Z)")
        level = obj.get("level")
        if not empty(level) and not (isinstance(level, str) and level.lower() in levels):
            add("FAIL", "level", number, "level", f"not one of {', '.join(sorted(levels))}")
        trace, span = obj.get("trace_id"), obj.get("span_id")
        if trace is not None:
            if not (isinstance(trace, str) and TRACE_RE.match(trace)):
                add("FAIL", "trace-id", number, "trace_id", "must be 32 lower-case hex digits (W3C trace-id)")
            elif set(trace) == {"0"}:
                add("FAIL", "trace-id", number, "trace_id", "all zeros is an invalid trace-id")
        elif require_trace:
            add("FAIL", "missing-trace", number, "trace_id", "missing (--require-trace)")
        if span is not None:
            if not (isinstance(span, str) and SPAN_RE.match(span)):
                add("FAIL", "span-id", number, "span_id", "must be 16 lower-case hex digits (W3C parent-id)")
            elif set(span) == {"0"}:
                add("FAIL", "span-id", number, "span_id", "all zeros is an invalid span id")
            if trace is None:
                add("WARN", "span-without-trace", number, "span_id", "span_id without trace_id")
        for path, key, value in walk(obj, ""):
            name = key.lower()
            if isinstance(value, (dict, list)):
                continue
            if name in CREDENTIAL_NAMES and not empty(value):
                add("FAIL", "pii-credential", number, path, "field name suggests a credential; remove or redact it")
                continue
            if isinstance(value, str):
                stripped = value.strip()
                if stripped.startswith(("Bearer ", "Basic ")):
                    add("FAIL", "pii-credential", number, path, "value is an HTTP Authorization credential")
                    continue
                if EMAIL_RE.match(stripped):
                    add("FAIL", "pii-value", number, path, "value is an e-mail address")
                    continue
                if CARD_RE.match(stripped):
                    digits = re.sub(r"[ -]", "", stripped)
                    if 13 <= len(digits) <= 19 and luhn(digits):
                        add("FAIL", "pii-value", number, path, "value looks like a payment card number (Luhn-valid)")
                        continue
            if name in PERSONAL_NAMES and not empty(value):
                add("WARN", "pii-name", number, path, "field name suggests personal data; confirm it is needed and allowed")
    if checked == 0:
        raise InputProblem("no log lines found")
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (f["line"], order[f["severity"]], f["rule"], f["field"]))
    counts: dict[str, int] = {}
    for f in findings:
        counts[f"{f['severity']} {f['rule']}"] = counts.get(f"{f['severity']} {f['rule']}", 0) + 1
    bad_lines = len({f["line"] for f in findings if f["severity"] == "FAIL"})
    return {"schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
            "lines": checked, "failing_lines": bad_lines, "required": required, "levels": sorted(levels),
            "counts": dict(sorted(counts.items())), "findings": findings}


def render(report: dict, limit: int) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {report['lines']} lines, {report['failing_lines']} failing: "
             f"{fails} fail, {warns} warn",
             "required: " + ", ".join(report["required"])]
    if report["counts"]:
        lines.append("by rule: " + ", ".join(f"{k} x{v}" for k, v in report["counts"].items()))
    for f in report["findings"][:limit]:
        lines.append(f"[{f['severity']}] {f['rule']}: line {f['line']}: {f['field']}: {f['message']}")
    if len(report["findings"]) > limit:
        lines.append(f"... {len(report['findings']) - limit} more findings (raise --max-findings)")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("logs", type=Path, help="JSON-lines log file")
    parser.add_argument("--require", action="append", default=[], metavar="FIELD",
                        help="additional required field (dotted path); repeatable")
    parser.add_argument("--levels", default=DEFAULT_LEVELS, help=f"comma-separated allowed levels (default {DEFAULT_LEVELS})")
    parser.add_argument("--require-trace", action="store_true", help="every line must carry a trace_id")
    parser.add_argument("--max-findings", type=int, default=50, help="findings listed in text output (default 50)")
    parser.add_argument("--json", action="store_true", help="print a JSON report (all findings)")
    args = parser.parse_args(argv)
    try:
        levels = {lv.strip().lower() for lv in args.levels.split(",") if lv.strip()}
        if not levels:
            raise InputProblem("--levels must name at least one level")
        if args.max_findings < 0:
            raise InputProblem("--max-findings must be >= 0")
        try:
            text = args.logs.read_text(encoding="utf-8")
        except OSError as exc:
            raise InputProblem(f"cannot read {args.logs}: {exc.strerror}") from exc
        required = ["timestamp", "level", "message"] + [r for r in args.require if r not in ("timestamp", "level", "message")]
        report = analyse(text.splitlines(), required, levels, args.require_trace)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report, args.max_findings))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
