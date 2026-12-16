#!/usr/bin/env python3
"""Check checked-plan contracts: project architecture, lifecycle, constraints, verifications and proofs.

Usage:
    plan_contract.py PLAN [PLAN ...] [--root DIR] [--changed-file PATH ...] [--json]
    plan_contract.py --all [--root DIR] [--changed-file PATH ...] [--json]
    plan_contract.py PLAN --fingerprint [--json]

Exit 0 pass, 1 contract findings, 2 invalid input. Deterministic: standard library plus PyYAML;
reads files and JSON proofs; never executes verification commands or uses the clock/network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from plan_evidence import validate_proofs
from plan_lib import (
    PlanInputError, fingerprint, is_record, load_yaml, placeholders, plan_label,
)
from plan_architecture import validate_architecture, validate_lifecycle
from plan_structure import (
    validate_constraints_and_requirements, validate_files, validate_identity, validate_verifications,
)

TOOL = "plan-contract"


def declared_proof_ids(plan: dict[str, Any]) -> set[str]:
    proofs = plan.get("proofs")
    if not isinstance(proofs, list):
        return set()
    return {
        str(item["id"]) for item in proofs
        if is_record(item) and isinstance(item.get("id"), str) and item["id"].strip() != ""
    }


def check_plan(path: Path, root: Path, changed_files: list[str]) -> list[dict[str, str]]:
    plan = load_yaml(path)
    if not is_record(plan):
        raise PlanInputError(f"{path}: plan must be a YAML mapping")
    label = plan_label(path, root)
    findings: list[dict[str, str]] = []

    def add(rule: str, where: str, message: str) -> None:
        findings.append({
            "rule": rule,
            "locator": f"{label}:{where}",
            "severity": "FAIL",
            "message": message,
        })

    for where, token in placeholders(plan):
        add("placeholder", where, f"placeholder value remains: {token}")
    validate_identity(plan, add)
    proof_ids = declared_proof_ids(plan)
    validate_architecture(plan, root, proof_ids, add)
    validate_lifecycle(plan, root, proof_ids, add)
    req_ids, constraint_ids = validate_constraints_and_requirements(plan, root, proof_ids, add)
    validate_verifications(plan, req_ids, constraint_ids, proof_ids, add)
    validate_files(plan, root, changed_files, add, path)
    validate_proofs(plan, root, proof_ids, add)
    return findings


def output_json(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, indent=2, sort_keys=True))


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check checked-plan contracts.")
    parser.add_argument("plans", nargs="*", help="Plan YAML file(s)")
    parser.add_argument("--root", help="Repository root (default: plan directory)")
    parser.add_argument("--changed-file", action="append", default=[], help="Changed path (repeatable)")
    parser.add_argument("--all", action="store_true", help="Check every plan under .well-architected/plans")
    parser.add_argument("--fingerprint", action="store_true", help="Print the canonical plan fingerprint")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)

    try:
        if args.fingerprint:
            if args.all or len(args.plans) != 1:
                raise PlanInputError("--fingerprint needs exactly one plan")
            plan_path = Path(args.plans[0])
            plan = load_yaml(plan_path)
            if not is_record(plan):
                raise PlanInputError(f"{plan_path}: plan must be a YAML mapping")
            root = Path(args.root).resolve() if args.root else plan_path.parent.resolve()
            output_json({
                "schema_version": 1, "tool": TOOL, "ok": True,
                "fingerprint": fingerprint(plan, root),
            })
            return 0

        if args.all:
            if args.plans:
                raise PlanInputError("--all cannot be combined with explicit plan files")
            root = Path(args.root or ".").resolve()
            plans = sorted((root / ".well-architected" / "plans").glob("*.yaml")) if (root / ".well-architected" / "plans").is_dir() else []
        else:
            if not args.plans:
                raise PlanInputError("provide a plan file or --all")
            plans = [Path(item) for item in args.plans]
            root = Path(args.root).resolve() if args.root else plans[0].parent.resolve()

        findings: list[dict[str, str]] = []
        for plan_path in plans:
            findings.extend(check_plan(plan_path, root, args.changed_file))
    except PlanInputError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    findings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    ok = not findings
    if args.json:
        output_json({
            "schema_version": 1, "tool": TOOL, "ok": ok,
            "plans": len(plans), "findings": findings,
        })
    else:
        status = "PASS" if ok else "FAIL"
        print(f"{status}: {len(plans)} plan(s), {len(findings)} finding(s)")
        for finding in findings:
            print(f"[FAIL] {finding['rule']}: {finding['locator']}: {finding['message']}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
