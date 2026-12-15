#!/usr/bin/env python3
"""Run every deterministic check's example cases and prove the checks behave as documented.

Usage:
    python3 tools/repo/run_checks.py                      # every checks.json in skills/ and hooks/
    python3 tools/repo/run_checks.py --only resilience-patterns
    python3 tools/repo/run_checks.py --only hooks --json

A `checks.json` file sits next to the `SKILL.md` it belongs to (or in `hooks/`) and lists the
scripts that skill ships, how to call them, and example cases with the expected result:

    {
      "schema_version": 1,
      "checks": [
        {
          "id": "retry-budget",
          "script": "scripts/retry_budget.py",
          "summary": "One line: what the check proves.",
          "usage": "CHAIN.yaml [--max-amplification N] [--json]",
          "json": true,
          "cases": [
            {"name": "safe chain passes", "args": ["assets/examples/chain-safe.yaml"],
             "exit": 0, "stdout_contains": ["PASS"]}
          ]
        }
      ]
    }

Paths are relative to the folder that holds `checks.json`, and every case runs with that folder
as the working directory. A case may also set `stdin` (text fed to the script),
`stdout_not_contains` and `stderr_contains`.

For every case the runner checks the exit code and the expected text, runs the case a second time
and requires byte-identical output (determinism), and, for checks with `"json": true` (the
default), reruns the first case that exits 0 or 1 with `--json` and requires a JSON object with
`schema_version` 1, the check id in `tool`, and an `ok` flag that matches the exit code.

Exit 0 when every case passes, 1 when any fails, 2 when a manifest is invalid.
Standard library only. Deterministic, no network.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from finding_contract import validate_payload

ROOT = Path(__file__).resolve().parents[2]
ID_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
CASE_KEYS = {"name", "args", "exit", "stdin", "stdout_contains", "stdout_not_contains", "stderr_contains"}
CHECK_KEYS = {"id", "script", "summary", "usage", "json", "cases", "contract", "python_min"}
TIMEOUT_SECONDS = 60


class ManifestError(Exception):
    pass


def discover() -> list[Path]:
    found = []
    for base in (ROOT / "skills", ROOT / "hooks"):
        for path in sorted(base.rglob("checks.json")):
            if "node_modules" in path.parts:
                continue
            found.append(path)
    return found


def owner_name(manifest: Path) -> str:
    """The skill name (folder of SKILL.md) or 'hooks' for the shared hooks folder."""
    if manifest.parent == ROOT / "hooks":
        return "hooks"
    return manifest.parent.name


def load_manifest(path: Path) -> list[dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ManifestError(f"{rel(path)}: not readable JSON: {exc}") from exc
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ManifestError(f"{rel(path)}: schema_version must be 1")
    checks = data.get("checks")
    if not isinstance(checks, list) or not checks:
        raise ManifestError(f"{rel(path)}: 'checks' must be a non-empty list")
    seen = set()
    for check in checks:
        if not isinstance(check, dict):
            raise ManifestError(f"{rel(path)}: every check must be an object")
        extra = set(check) - CHECK_KEYS
        if extra:
            raise ManifestError(f"{rel(path)}: unknown keys {sorted(extra)}")
        cid = check.get("id")
        if not isinstance(cid, str) or not ID_RE.match(cid):
            raise ManifestError(f"{rel(path)}: check id {cid!r} must be lowercase-kebab-case")
        if cid in seen:
            raise ManifestError(f"{rel(path)}: duplicate check id {cid}")
        seen.add(cid)
        for key in ("script", "summary", "usage"):
            if not isinstance(check.get(key), str) or not check[key].strip():
                raise ManifestError(f"{rel(path)}: check {cid} needs a non-empty '{key}'")
        script = (path.parent / check["script"]).resolve()
        if not str(script).startswith(str(path.parent.resolve()) + os.sep) or not script.is_file():
            raise ManifestError(f"{rel(path)}: check {cid} script {check['script']} is missing or outside the folder")
        if script.suffix != ".py":
            raise ManifestError(f"{rel(path)}: check {cid} script must be a Python file")
        contract = check.get("contract")
        if contract is not None and contract != 2:
            raise ManifestError(f"{rel(path)}: check {cid} contract must be 2 when declared")
        python_min = check.get("python_min")
        if python_min is not None and (
            not isinstance(python_min, str) or not re.match(r"^\d+\.\d+$", python_min)
        ):
            raise ManifestError(f"{rel(path)}: check {cid} python_min must look like '3.11'")
        cases = check.get("cases")
        if not isinstance(cases, list) or not cases:
            raise ManifestError(f"{rel(path)}: check {cid} needs at least one case")
        for case in cases:
            if not isinstance(case, dict):
                raise ManifestError(f"{rel(path)}: check {cid} has a case that is not an object")
            extra = set(case) - CASE_KEYS
            if extra:
                raise ManifestError(f"{rel(path)}: check {cid} case has unknown keys {sorted(extra)}")
            if not isinstance(case.get("name"), str) or not isinstance(case.get("args"), list):
                raise ManifestError(f"{rel(path)}: check {cid} case needs 'name' and 'args'")
            if not all(isinstance(a, str) for a in case["args"]):
                raise ManifestError(f"{rel(path)}: check {cid} case '{case['name']}' args must be strings")
            if case.get("exit") not in (0, 1, 2):
                raise ManifestError(f"{rel(path)}: check {cid} case '{case['name']}' exit must be 0, 1 or 2")
            for key in ("stdout_contains", "stdout_not_contains", "stderr_contains"):
                value = case.get(key, [])
                if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                    raise ManifestError(f"{rel(path)}: check {cid} case '{case['name']}' {key} must be a list of strings")
    return checks


def rel(path: Path) -> str:
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def execute(folder: Path, script: str, args: list[str], stdin: str | None) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env["PYTHONHASHSEED"] = "0"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return subprocess.run(
        [sys.executable, script, *args],
        cwd=folder,
        input=stdin if stdin is not None else "",
        capture_output=True,
        text=True,
        timeout=TIMEOUT_SECONDS,
        env=env,
    )


def python_problem(check: dict) -> str | None:
    minimum = check.get("python_min")
    if not isinstance(minimum, str):
        return None
    need = tuple(int(part) for part in minimum.split("."))
    have = sys.version_info[:2]
    if have < need:
        return f"requires Python {minimum}+; running {have[0]}.{have[1]}"
    return None


def run_case(folder: Path, check: dict, case: dict) -> list[str]:
    problem = python_problem(check)
    if problem is not None:
        return [problem]
    problems = []
    try:
        first = execute(folder, check["script"], case["args"], case.get("stdin"))
        second = execute(folder, check["script"], case["args"], case.get("stdin"))
    except subprocess.TimeoutExpired:
        return [f"timed out after {TIMEOUT_SECONDS}s"]
    if first.returncode != case["exit"]:
        problems.append(f"exit {first.returncode}, expected {case['exit']}; stderr: {first.stderr.strip()[:300]}")
    for needle in case.get("stdout_contains", []):
        if needle not in first.stdout:
            problems.append(f"stdout lacks {needle!r}")
    for needle in case.get("stdout_not_contains", []):
        if needle in first.stdout:
            problems.append(f"stdout unexpectedly contains {needle!r}")
    for needle in case.get("stderr_contains", []):
        if needle not in first.stderr:
            problems.append(f"stderr lacks {needle!r}")
    if (first.stdout, first.stderr, first.returncode) != (second.stdout, second.stderr, second.returncode):
        problems.append("not deterministic: two runs gave different output")
    return problems


def run_json_case(folder: Path, check: dict) -> list[str]:
    problem = python_problem(check)
    if problem is not None:
        return [problem]
    case = next((c for c in check["cases"] if c["exit"] in (0, 1)), None)
    if case is None:
        return ["json: no case that exits 0 or 1 to run with --json"]
    try:
        result = execute(folder, check["script"], [*case["args"], "--json"], case.get("stdin"))
    except subprocess.TimeoutExpired:
        return [f"json: timed out after {TIMEOUT_SECONDS}s"]
    try:
        payload = json.loads(result.stdout)
    except json.JSONDecodeError:
        return [f"json: '{case['name']}' with --json did not print valid JSON"]
    problems = []
    if not isinstance(payload, dict) or payload.get("schema_version") != 1:
        problems.append("json: missing schema_version 1")
        return problems
    if payload.get("tool") != check["id"]:
        problems.append(f"json: 'tool' is {payload.get('tool')!r}, expected {check['id']!r}")
    if not isinstance(payload.get("ok"), bool):
        problems.append("json: 'ok' must be true or false")
    elif payload["ok"] != (result.returncode == 0):
        problems.append(f"json: ok={payload['ok']} but exit code {result.returncode}")
    if result.returncode != case["exit"]:
        problems.append(f"json: exit {result.returncode} with --json, expected {case['exit']}")
    if check.get("contract") == 2:
        problems.extend(f"contract: {message}" for message in validate_payload(payload))
    return problems


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", action="append", default=[], help="skill name (or 'hooks'); repeatable")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)

    manifests = [m for m in discover() if not args.only or owner_name(m) in args.only]
    if args.only and not manifests:
        print(f"No checks.json found for: {', '.join(args.only)}", file=sys.stderr)
        return 2

    results = []
    invalid = []
    for manifest in manifests:
        try:
            checks = load_manifest(manifest)
        except ManifestError as exc:
            invalid.append(str(exc))
            continue
        for check in checks:
            for case in check["cases"]:
                problems = run_case(manifest.parent, check, case)
                results.append({"owner": owner_name(manifest), "check": check["id"], "case": case["name"],
                                "ok": not problems, "problems": problems})
            if check.get("json", True):
                problems = run_json_case(manifest.parent, check)
                results.append({"owner": owner_name(manifest), "check": check["id"], "case": "--json contract",
                                "ok": not problems, "problems": problems})

    failed = [r for r in results if not r["ok"]]
    if args.json:
        print(json.dumps({"schema_version": 1, "tool": "run-checks", "ok": not failed and not invalid,
                          "manifests": len(manifests), "cases": len(results), "failed": failed,
                          "invalid_manifests": invalid}, indent=2, sort_keys=True))
    else:
        for message in invalid:
            print(f"INVALID {message}")
        for r in results:
            status = "ok  " if r["ok"] else "FAIL"
            print(f"{status} {r['owner']} / {r['check']} / {r['case']}")
            for problem in r["problems"]:
                print(f"       - {problem}")
        print(f"\n{len(manifests)} manifests, {len(results)} cases, {len(failed)} failed, {len(invalid)} invalid")
    if invalid:
        return 2
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
