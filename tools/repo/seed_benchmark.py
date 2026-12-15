#!/usr/bin/env python3
"""Measure deterministic checks against seeded defects and clean baselines.

Usage:
    python3 tools/repo/seed_benchmark.py
    python3 tools/repo/seed_benchmark.py --only blocking-index --only sql-injection-sink
    python3 tools/repo/seed_benchmark.py --json

Each entry in seeded-defects.json pairs a fixture with a deliberate defect
(``defect_args``) and its clean counterpart (``clean_args``). The runner copies
the skill folder to a temporary directory, runs the owning check on both
inputs, and records whether it:

  * caught the seeded defect with the expected rule;
  * pointed at the expected locator (file:line or the structured locator);
  * passed the clean baseline without a FAIL finding.

Exit 0 when every defect is detected, located and clean; 1 otherwise; 2 when
the manifest is invalid. Standard library only. Deterministic, no network.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from finding_contract import finding_locator, finding_rule

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = Path(__file__).with_name("seeded-defects.json")
REQUIRED = {
    "id", "skill", "check", "folder", "defect_args", "clean_args",
    "expected_rule", "expected_locator",
}
TIMEOUT_SECONDS = 60


class ManifestError(Exception):
    pass


def load_manifest(path: Path) -> list[dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ManifestError(f"{path.name}: not readable JSON: {exc}") from exc
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ManifestError(f"{path.name}: schema_version must be 1")
    defects = data.get("defects")
    if not isinstance(defects, list) or not defects:
        raise ManifestError(f"{path.name}: 'defects' must be a non-empty list")
    seen: set[str] = set()
    for defect in defects:
        if not isinstance(defect, dict):
            raise ManifestError("every defect must be an object")
        if set(defect) != REQUIRED:
            raise ManifestError(f"defect keys must be {sorted(REQUIRED)}; got {sorted(defect)}")
        did = defect.get("id")
        if not isinstance(did, str) or not did or did in seen:
            raise ManifestError(f"defect id must be a unique non-empty string; got {did!r}")
        seen.add(did)
        for key in ("skill", "check", "folder", "expected_rule", "expected_locator"):
            if not isinstance(defect.get(key), str) or not defect[key].strip():
                raise ManifestError(f"{did}: '{key}' must be a non-empty string")
        folder = ROOT / defect["folder"]
        if not folder.is_dir():
            raise ManifestError(f"{did}: folder {defect['folder']} does not exist")
        manifest = folder / "checks.json"
        if not manifest.is_file():
            raise ManifestError(f"{did}: {manifest.relative_to(ROOT)} is missing")
        checks = json.loads(manifest.read_text(encoding="utf-8")).get("checks", [])
        if not any(item.get("id") == defect["check"] for item in checks):
            raise ManifestError(f"{did}: check '{defect['check']}' is not in {manifest.relative_to(ROOT)}")
        for key in ("defect_args", "clean_args"):
            args = defect.get(key)
            if not isinstance(args, list) or not all(isinstance(a, str) for a in args):
                raise ManifestError(f"{did}: '{key}' must be a list of strings")
    return defects


def run_check(folder: Path, script: Path, args: list[str]) -> tuple[int, dict | None, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env["PYTHONHASHSEED"] = "0"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    try:
        result = subprocess.run(
            [sys.executable, str(script), *args, "--json"],
            cwd=folder,
            capture_output=True,
            text=True,
            timeout=TIMEOUT_SECONDS,
            env=env,
        )
    except subprocess.TimeoutExpired:
        return 124, None, f"timed out after {TIMEOUT_SECONDS}s"
    try:
        payload = json.loads(result.stdout)
    except json.JSONDecodeError:
        return result.returncode, None, result.stderr.strip()[:300] or "no JSON on stdout"
    return result.returncode, payload, result.stderr.strip()[:300]


def fails(payload: dict | None) -> list[dict]:
    if not isinstance(payload, dict):
        return []
    found = []
    for key in ("findings", "gate_findings"):
        for finding in payload.get(key, []) or []:
            if isinstance(finding, dict) and finding.get("severity") == "FAIL":
                found.append(finding)
    return found


def run_defect(defect: dict) -> dict:
    source = ROOT / defect["folder"]
    with tempfile.TemporaryDirectory(prefix="wa-seeded-") as temp:
        copy = Path(temp) / source.name
        shutil.copytree(source, copy, ignore=shutil.ignore_patterns("__pycache__"))
        checks = json.loads((copy / "checks.json").read_text(encoding="utf-8"))["checks"]
        check = next(item for item in checks if item["id"] == defect["check"])
        script = copy / check["script"]

        defect_code, defect_payload, defect_error = run_check(copy, script, defect["defect_args"])
        clean_code, clean_payload, clean_error = run_check(copy, script, defect["clean_args"])

        defect_findings = fails(defect_payload)
        matching = [f for f in defect_findings if finding_rule(f) == defect["expected_rule"]]
        detected = bool(matching)
        located = any(defect["expected_locator"] in (finding_locator(f) or "") for f in matching)
        clean_findings = fails(clean_payload)
        clean_ok = clean_code == 0 and not clean_findings and isinstance(clean_payload, dict) and clean_payload.get("ok") is True
        return {
            "id": defect["id"],
            "skill": defect["skill"],
            "check": defect["check"],
            "expected_rule": defect["expected_rule"],
            "expected_locator": defect["expected_locator"],
            "defect_exit": defect_code,
            "defect_error": defect_error or None,
            "detected": detected,
            "located": located,
            "clean_exit": clean_code,
            "clean_error": clean_error or None,
            "clean_ok": clean_ok,
            "false_positives": len(clean_findings),
            "ok": detected and located and clean_ok,
        }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", action="append", default=[], help="defect id; repeatable")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)

    try:
        defects = load_manifest(MANIFEST)
    except ManifestError as exc:
        print(f"INVALID {exc}", file=sys.stderr)
        return 2
    if args.only:
        wanted = set(args.only)
        defects = [defect for defect in defects if defect["id"] in wanted]
        if not defects:
            print(f"No seeded defect matches: {', '.join(args.only)}", file=sys.stderr)
            return 2

    results = [run_defect(defect) for defect in defects]
    detected = sum(1 for r in results if r["detected"])
    located = sum(1 for r in results if r["located"])
    clean = sum(1 for r in results if r["clean_ok"])
    false_positives = sum(r["false_positives"] for r in results)
    ok = all(r["ok"] for r in results)

    if args.json:
        print(json.dumps({
            "schema_version": 1,
            "tool": "seed-benchmark",
            "ok": ok,
            "defects": len(results),
            "detected": detected,
            "located": located,
            "clean_passes": clean,
            "false_positives": false_positives,
            "results": results,
        }, indent=2, sort_keys=True))
    else:
        for r in results:
            status = "ok  " if r["ok"] else "FAIL"
            print(f"{status} {r['id']} / {r['skill']} / {r['check']}")
            if not r["detected"]:
                print(f"       - rule {r['expected_rule']} not emitted (exit {r['defect_exit']})")
            if r["detected"] and not r["located"]:
                print(f"       - locator did not contain {r['expected_locator']!r}")
            if not r["clean_ok"]:
                print(f"       - clean baseline failed (exit {r['clean_exit']}, {r['false_positives']} false positives)")
        print(
            f"\n{len(results)} defects, {detected} detected, {located} located, "
            f"{clean} clean baselines, {false_positives} false positives"
        )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
