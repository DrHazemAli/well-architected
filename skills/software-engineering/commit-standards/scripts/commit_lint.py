#!/usr/bin/env python3
"""Check one Git commit message against the repository commit standard.

Usage:
    python3 scripts/commit_lint.py COMMIT_MSG_FILE [--json]

Input: a file containing the commit message, as passed to a Husky `commit-msg` hook (usually
`$1`). Lines beginning with `#` and blank lines before the header are ignored. The first non-comment
line is the header.

Rules:
  * The header is `type(scope)!: description` or `type: description`.
  * The type is one of feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert.
  * The scope, when present, is lowercase letters, digits, dot, underscore, slash or hyphen.
  * `!` marks a breaking change and may appear before the colon.
  * The header is 72 characters or fewer (repository policy, not the Conventional Commits spec).
  * The description is non-empty and does not end with a period.
  * A body, when present, is separated from the header by one blank line.
  * Merge, Revert, fixup! and squash! headers are accepted as explicit exceptions.

Exit codes: 0 valid, 1 invalid commit message, 2 invalid input. `--json` prints `schema_version`,
`tool`, `ok`, `header`, `findings` and `exceptions`.

Deterministic: standard library only; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "commit-lint"
TYPES = {"feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore",
         "revert"}
HEADER = re.compile(r"^(?P<type>[a-z]+)(?:\((?P<scope>[a-z0-9][a-z0-9._/-]*)\))?"
                    r"(?P<breaking>!)?: (?P<description>.+)$")
EXCEPTIONS = ("Merge ", "Revert \"", "fixup! ", "squash! ")


def first_content_line(text: str) -> tuple[str, list[str]]:
    lines = text.splitlines()
    for index, line in enumerate(lines):
        stripped = line.strip()
        if stripped and not stripped.startswith("#"):
            return stripped, lines[index + 1:]
    return "", []


def check(text: str) -> tuple[bool, str, list[str], list[str]]:
    header, rest = first_content_line(text)
    findings: list[str] = []
    exceptions: list[str] = []
    if header == "":
        return False, "", ["commit message is empty"], []
    if header.startswith(EXCEPTIONS):
        exceptions.append(header.split(" ", 1)[0])
        return True, header, findings, exceptions
    if len(header) > 72:
        findings.append(f"header is {len(header)} characters; policy maximum is 72")
    match = HEADER.match(header)
    if not match:
        findings.append("header must be 'type(scope)!: description' or 'type: description'")
        return False, header, findings, exceptions
    kind = match.group("type")
    if kind not in TYPES:
        findings.append(f"unknown type '{kind}'; use one of {', '.join(sorted(TYPES))}")
    description = match.group("description").strip()
    if description == "":
        findings.append("description is empty")
    if description.endswith("."):
        findings.append("description must not end with a period")
    if rest:
        if rest[0].strip() != "":
            findings.append("body must start with a blank line after the header")
    return not findings, header, findings, exceptions


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a commit message.")
    parser.add_argument("message", help="commit message file")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    path = Path(args.message)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        print(f"ERROR: cannot read {path}: {exc}", file=sys.stderr)
        return 2
    ok, header, findings, exceptions = check(text)
    payload = {"schema_version": 1, "tool": TOOL, "ok": ok, "header": header,
               "findings": findings, "exceptions": exceptions}
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
        return 0 if ok else 1
    if ok:
        print(f"PASS: {header}")
        for exception in exceptions:
            print(f"  accepted exception: {exception}")
    else:
        print(f"FAIL: {header or '(empty message)'}")
        for finding in findings:
            print(f"  - {finding}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
