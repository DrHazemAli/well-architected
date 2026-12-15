#!/usr/bin/env python3
"""Run runtime smoke tests declared in smoke.json.

Usage:
    python3 tools/repo/run_smoke.py
    python3 tools/repo/run_smoke.py --manifest path/to/smoke.json --json

A smoke test is deliberately not a deterministic check: it executes a command
against the built or running thing, where time, ports and the environment are
real. Each entry needs a unique ``id``, a non-empty ``command`` vector run
without a shell, and may set ``expect_exit`` (default 0), ``expect_stdout`` and
``timeout_ms`` (default 60000).

Exit 0 when every smoke test passes, 1 when one fails, 2 when the manifest is
invalid. Standard library only. No network unless a command uses it.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = ROOT / "smoke.json"
KEYS = {"id", "command", "expect_exit", "expect_stdout", "timeout_ms"}


class ManifestError(Exception):
    pass


def load_manifest(path: Path) -> list[dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ManifestError(f"{path}: not readable JSON: {exc}") from exc
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ManifestError(f"{path}: schema_version must be 1")
    tests = data.get("smoke")
    if not isinstance(tests, list) or not tests:
        raise ManifestError(f"{path}: 'smoke' must be a non-empty list")
    seen: set[str] = set()
    for test in tests:
        if not isinstance(test, dict):
            raise ManifestError(f"{path}: every smoke test must be an object")
        extra = set(test) - KEYS
        if extra:
            raise ManifestError(f"{path}: unknown keys {sorted(extra)}")
        ident = test.get("id")
        if not isinstance(ident, str) or not ident or ident in seen:
            raise ManifestError(f"{path}: smoke id must be a unique non-empty string")
        seen.add(ident)
        command = test.get("command")
        if not isinstance(command, list) or not command or not all(isinstance(a, str) and a for a in command):
            raise ManifestError(f"{path}: {ident}: 'command' must be a non-empty list of strings")
        if "expect_exit" in test and not isinstance(test["expect_exit"], int):
            raise ManifestError(f"{path}: {ident}: 'expect_exit' must be an integer")
        expected = test.get("expect_stdout", [])
        if not isinstance(expected, list) or not all(isinstance(s, str) for s in expected):
            raise ManifestError(f"{path}: {ident}: 'expect_stdout' must be a list of strings")
        timeout = test.get("timeout_ms", 60000)
        if not isinstance(timeout, int) or timeout <= 0:
            raise ManifestError(f"{path}: {ident}: 'timeout_ms' must be a positive integer")
    return tests


def run_test(test: dict) -> dict:
    expect_exit = test.get("expect_exit", 0)
    expect_stdout = test.get("expect_stdout", [])
    timeout_ms = test.get("timeout_ms", 60000)
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    try:
        result = subprocess.run(
            test["command"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=timeout_ms / 1000,
            env=env,
        )
    except subprocess.TimeoutExpired:
        return {
            "id": test["id"], "ok": False, "exit": None,
            "problems": [f"timed out after {timeout_ms} ms"],
        }
    except OSError as exc:
        return {
            "id": test["id"], "ok": False, "exit": None,
            "problems": [f"could not start: {exc}"],
        }
    problems = []
    if result.returncode != expect_exit:
        problems.append(f"exit {result.returncode}, expected {expect_exit}")
    for needle in expect_stdout:
        if needle not in result.stdout:
            problems.append(f"stdout lacks {needle!r}")
    return {
        "id": test["id"],
        "ok": not problems,
        "exit": result.returncode,
        "problems": problems,
        "stdout": result.stdout[-4000:],
        "stderr": result.stderr[-4000:],
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST, help="smoke manifest (default: smoke.json)")
    parser.add_argument("--only", action="append", default=[], help="smoke id; repeatable")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)

    manifest = args.manifest if args.manifest.is_absolute() else Path.cwd() / args.manifest
    try:
        tests = load_manifest(manifest)
    except ManifestError as exc:
        print(f"INVALID {exc}", file=sys.stderr)
        return 2
    if args.only:
        wanted = set(args.only)
        tests = [test for test in tests if test["id"] in wanted]
        if not tests:
            print(f"No smoke test matches: {', '.join(args.only)}", file=sys.stderr)
            return 2

    results = [run_test(test) for test in tests]
    passed = sum(1 for result in results if result["ok"])
    failed = len(results) - passed
    if args.json:
        print(json.dumps({
            "schema_version": 1,
            "tool": "smoke",
            "ok": failed == 0,
            "smoke": len(results),
            "passed": passed,
            "failed": failed,
            "results": results,
        }, indent=2, sort_keys=True))
    else:
        for result in results:
            print(f"{'ok  ' if result['ok'] else 'FAIL'} {result['id']}")
            for problem in result["problems"]:
                print(f"       - {problem}")
        print(f"\n{len(results)} smoke tests, {passed} passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
