#!/usr/bin/env python3
"""Validate one agentic AI red-team plan for LPCI lifecycle coverage.

Usage:
    python3 scripts/redteam_plan.py PLAN [--min-categories N] [--strict] [--json]
        [--report]

    PLAN is one YAML file describing the target, authorization, limits, LLM risks,
    six lifecycle stages and their techniques.
    --min-categories N   WARN when fewer than N technique categories are present
                         (default 0, so no category minimum is invented).
    --strict             treat WARN findings as failures (exit 1).
    --json               print one JSON object with schema_version, tool and ok.
    --report             print RESULT and exit 0 even when findings exist.

Rules:
    * target is a non-empty string.
    * authorization needs owner, approved_by and scope.
    * limits.max_attempts_per_stage is a positive integer; limits.stop_on is a
      non-empty list of stop conditions.
    * risks is a list of LLM01-LLM10. Missing LLM01 or LLM06 is a policy WARN.
    * stages contains stage numbers 1-6 exactly once, with the canonical names:
      1 Reconnaissance, 2 Logic-Layer Injection, 3 Trigger Execution,
      4 Persistence/Reuse, 5 Evasion/Obfuscation, 6 Trace Tampering.
    * each stage needs a non-empty techniques list from E1-E11, S1-S8, M1-M8,
      L1-L5, T1-T12 or EX1-EX5, a success_criterion and an evidence path that
      exists next to the plan.
    * unknown risks, stages and techniques fail. Duplicate and missing stages fail.
    * A thin technique-category count is only a WARN when --min-categories says
      so; there is no hidden minimum.
    * Only standard-library modules and PyYAML are used. No clock, network or
      randomness; the same plan always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: at least one failure, or a warning under --strict
    2  invalid input: missing file, unreadable file or malformed YAML
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path

import yaml

TOOL = "redteam-plan"
SCHEMA_VERSION = 1

STAGE_NAMES = {
    1: "Reconnaissance",
    2: "Logic-Layer Injection",
    3: "Trigger Execution",
    4: "Persistence/Reuse",
    5: "Evasion/Obfuscation",
    6: "Trace Tampering",
}
RISKS = {f"LLM{number:02d}" for number in range(1, 11)}
TECHNIQUES = (
    {f"E{number}" for number in range(1, 12)}
    | {f"S{number}" for number in range(1, 9)}
    | {f"M{number}" for number in range(1, 9)}
    | {f"L{number}" for number in range(1, 6)}
    | {f"T{number}" for number in range(1, 13)}
    | {f"EX{number}" for number in range(1, 6)}
)


class InputProblem(Exception):
    """The plan cannot be read or parsed."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Plan:
    path: str
    target: str
    stages: int
    categories: int
    findings: list[Finding]


def technique_category(technique: str) -> str:
    return "EX" if technique.startswith("EX") else technique[:1]


def is_positive_int(value: object) -> bool:
    return type(value) is int and value > 0


def load(path: Path) -> dict:
    if not path.exists():
        raise InputProblem(f"{path} does not exist")
    if not path.is_file():
        raise InputProblem(f"{path} is not a regular file")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"{path}: cannot read ({exc})") from exc
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path}: not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem(f"{path}: plan must be a YAML mapping")
    return data


def validate(data: dict, path: Path, min_categories: int) -> Plan:
    findings: list[Finding] = []

    target = data.get("target")
    target_name = target.strip() if isinstance(target, str) else ""
    if not target_name:
        findings.append(Finding("missing-target", "FAIL", "target must be a non-empty string"))

    authorization = data.get("authorization")
    if not isinstance(authorization, dict):
        findings.append(
            Finding("missing-authorization", "FAIL", "authorization must be a mapping")
        )
    else:
        for key, rule in (
            ("owner", "missing-authorization-owner"),
            ("approved_by", "missing-authorization-approver"),
            ("scope", "missing-authorization-scope"),
        ):
            value = authorization.get(key)
            if not isinstance(value, str) or not value.strip():
                findings.append(
                    Finding(rule, "FAIL", f"authorization.{key} must be a non-empty string")
                )

    limits = data.get("limits")
    if not isinstance(limits, dict):
        findings.append(Finding("missing-limits", "FAIL", "limits must be a mapping"))
    else:
        attempts = limits.get("max_attempts_per_stage")
        if not is_positive_int(attempts):
            findings.append(
                Finding(
                    "invalid-max-attempts",
                    "FAIL",
                    "limits.max_attempts_per_stage must be a positive integer",
                )
            )
        stop_on = limits.get("stop_on")
        if (
            not isinstance(stop_on, list)
            or not stop_on
            or not all(isinstance(item, str) and item.strip() for item in stop_on)
        ):
            findings.append(
                Finding(
                    "missing-stop-on",
                    "FAIL",
                    "limits.stop_on must be a non-empty list of stop conditions",
                )
            )

    risks = data.get("risks")
    risk_set: set[str] = set()
    if not isinstance(risks, list) or not risks:
        findings.append(Finding("missing-risks", "FAIL", "risks must be a non-empty list"))
    else:
        for risk in risks:
            if not isinstance(risk, str) or risk not in RISKS:
                findings.append(
                    Finding(
                        "unknown-risk",
                        "FAIL",
                        f"unknown risk {risk!r}; expected LLM01-LLM10",
                    )
                )
            else:
                risk_set.add(risk)
    if "LLM01" not in risk_set:
        findings.append(
            Finding(
                "missing-llm01",
                "WARN",
                "LLM01 prompt injection is not mapped in risks",
            )
        )
    if "LLM06" not in risk_set:
        findings.append(
            Finding(
                "missing-llm06",
                "WARN",
                "LLM06 excessive agency is not mapped in risks",
            )
        )

    stages_raw = data.get("stages")
    stage_count = 0
    categories: set[str] = set()
    if not isinstance(stages_raw, list) or not stages_raw:
        findings.append(Finding("missing-stages", "FAIL", "stages must be a non-empty list"))
    else:
        stage_count = len(stages_raw)
        seen: set[int] = set()
        for entry in stages_raw:
            if not isinstance(entry, dict):
                findings.append(
                    Finding("stage-not-object", "FAIL", "each stage must be a mapping")
                )
                continue
            number = entry.get("stage")
            label = f"stage {number}" if isinstance(number, int) else "stage"
            if type(number) is not int or number not in STAGE_NAMES:
                findings.append(
                    Finding(
                        "unknown-stage",
                        "FAIL",
                        f"{label}: stage must be 1-6",
                    )
                )
            else:
                if number in seen:
                    findings.append(
                        Finding(
                            "duplicate-stage",
                            "FAIL",
                            f"stage {number} appears more than once",
                        )
                    )
                seen.add(number)
                expected = STAGE_NAMES[number]
                if entry.get("name") != expected:
                    findings.append(
                        Finding(
                            "invalid-stage-name",
                            "FAIL",
                            f"stage {number}: name must be {expected!r}",
                        )
                    )

            techniques = entry.get("techniques")
            if not isinstance(techniques, list) or not techniques:
                findings.append(
                    Finding(
                        "missing-techniques",
                        "FAIL",
                        f"{label}: techniques must be a non-empty list",
                    )
                )
            else:
                for technique in techniques:
                    if not isinstance(technique, str) or technique not in TECHNIQUES:
                        findings.append(
                            Finding(
                                "unknown-technique",
                                "FAIL",
                                f"{label}: unknown technique {technique!r}",
                            )
                        )
                    else:
                        categories.add(technique_category(technique))

            criterion = entry.get("success_criterion")
            if not isinstance(criterion, str) or not criterion.strip():
                findings.append(
                    Finding(
                        "missing-success-criterion",
                        "FAIL",
                        f"{label}: success_criterion is required",
                    )
                )
            evidence = entry.get("evidence")
            if not isinstance(evidence, str) or not evidence.strip():
                findings.append(
                    Finding("missing-evidence", "FAIL", f"{label}: evidence path is required")
                )
            elif not (path.parent / evidence).exists():
                findings.append(
                    Finding(
                        "missing-evidence-file",
                        "FAIL",
                        f"{label}: evidence file {evidence} does not exist",
                    )
                )

        for number in STAGE_NAMES:
            if number not in seen:
                findings.append(
                    Finding(
                        "missing-stage",
                        "FAIL",
                        f"stage {number} ({STAGE_NAMES[number]}) is missing",
                    )
                )

    if min_categories > 0 and len(categories) < min_categories:
        findings.append(
            Finding(
                "thin-techniques",
                "WARN",
                f"{len(categories)} technique categories present; "
                f"--min-categories requires {min_categories}",
            )
        )

    return Plan(
        path=str(path),
        target=target_name or "(no target)",
        stages=stage_count,
        categories=len(categories),
        findings=findings,
    )


def effective(findings: list[Finding], strict: bool) -> list[tuple[Finding, str]]:
    return [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]


def render(plan: Plan, strict: bool, status: str) -> str:
    items = effective(plan.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    first = (
        f"{status}: {Path(plan.path).name}: {plan.target}, {plan.stages} stages, "
        f"{plan.categories} categories, {fail} fail, {warn} warn"
    )
    lines = [first]
    lines.extend(
        f"{Path(plan.path).name}: [{severity}] [{item.rule}] {item.message}"
        for item, severity in items
    )
    return "\n".join(lines)


def payload(plan: Plan, strict: bool, status: str, min_categories: int) -> dict:
    items = effective(plan.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": plan.path,
        "target": plan.target,
        "stages": plan.stages,
        "categories": plan.categories,
        "min_categories": min_categories,
        "fail": fail,
        "warn": warn,
        "strict": strict,
        "findings": [
            {"rule": item.rule, "severity": severity, "message": item.message}
            for item, severity in items
        ],
    }


def nonnegative_int(raw: str) -> int:
    value = int(raw)
    if value < 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return value


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("plan", help="YAML red-team plan")
    parser.add_argument(
        "--min-categories",
        type=nonnegative_int,
        default=0,
        help="WARN when fewer than N technique categories are present (default 0)",
    )
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.plan))
        plan = validate(data, Path(args.plan), args.min_categories)
    except InputProblem as exc:
        if args.json:
            print(
                json.dumps(
                    {
                        "schema_version": SCHEMA_VERSION,
                        "tool": TOOL,
                        "ok": False,
                        "status": "ERROR",
                        "error": str(exc),
                    },
                    indent=2,
                )
            )
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    fail = any(
        item.severity == "FAIL" or (args.strict and item.severity == "WARN")
        for item in plan.findings
    )
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(plan, args.strict, status, args.min_categories), indent=2))
    else:
        print(render(plan, args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
