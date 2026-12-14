#!/usr/bin/env python3
"""Check a repository's Husky setup: prepare script, dependency, hooks and referenced scripts.

Usage:
    python3 scripts/husky_check.py REPO [--json]

Rules:
  * package.json exists and is valid JSON.
  * scripts.prepare contains "husky".
  * husky is declared in dependencies or devDependencies.
  * .husky exists and contains at least one hook file (excluding the generated `_` directory).
  * Every hook file is non-empty, starts with a shebang, and is executable.
  * A hook that calls a .py/.js/.mjs/.cjs/.sh file references a file that exists under REPO.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input. `--json` prints
`schema_version`, `tool`, `ok`, `hooks`, `findings` and `warnings`.

Deterministic: standard library only; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

TOOL = "husky-check"
HOOK_REF = re.compile(r"(?:python3?|node|sh|bash)\s+([^\s\"']+\.(?:py|js|mjs|cjs|sh))")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a Husky setup.")
    parser.add_argument("repo", help="repository root")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    repo = Path(args.repo)
    package = repo / "package.json"
    try:
        data = json.loads(package.read_text(encoding="utf-8"))
    except OSError as exc:
        print(f"ERROR: cannot read {package}: {exc}", file=sys.stderr)
        return 2
    except json.JSONDecodeError as exc:
        print(f"ERROR: {package} is not valid JSON: {exc}", file=sys.stderr)
        return 2
    if not isinstance(data, dict):
        print("ERROR: package.json must be an object", file=sys.stderr)
        return 2
    husky = repo / ".husky"
    if not husky.is_dir():
        print(f"ERROR: {husky} does not exist", file=sys.stderr)
        return 2
    findings: list[str] = []
    hooks = sorted(path for path in husky.iterdir()
                   if path.is_file() and path.name != ".gitignore")
    if not hooks:
        findings.append(".husky contains no hook files")
    prepare = (data.get("scripts") or {}).get("prepare")
    if not isinstance(prepare, str) or "husky" not in prepare:
        findings.append('package.json scripts.prepare must contain "husky"')
    dependencies = {**(data.get("dependencies") or {}), **(data.get("devDependencies") or {})}
    if "husky" not in dependencies:
        findings.append("package.json must declare husky in dependencies or devDependencies")
    for hook in hooks:
        text = hook.read_text(encoding="utf-8", errors="replace")
        if text.strip() == "":
            findings.append(f"{hook.name}: hook is empty")
        if not text.startswith("#!"):
            findings.append(f"{hook.name}: hook must start with a shebang")
        if not os.access(hook, os.X_OK):
            findings.append(f"{hook.name}: hook is not executable")
        for reference in HOOK_REF.findall(text):
            if reference.startswith(("/", "$", "./")) or reference.startswith("~"):
                continue
            if not (repo / reference).is_file():
                findings.append(f"{hook.name}: references missing file {reference}")
    findings.sort()
    payload = {"schema_version": 1, "tool": TOOL, "ok": not findings,
               "hooks": [hook.name for hook in hooks], "findings": findings, "warnings": []}
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
    else:
        print(f"{'PASS' if not findings else 'FAIL'}: {len(hooks)} hook(s), "
              f"{len(findings)} fail, 0 warn")
        for finding in findings:
            print(f"[FAIL] {finding}")
    return 0 if not findings else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
