#!/usr/bin/env python3
"""Validate one OWASP Top 10:2025 and ASVS 5.0 system register.

Usage:
    python3 scripts/top10_review.py REGISTER [--min-chapters N] [--strict] [--json] [--report]

    REGISTER is one YAML file describing a system, its ASVS level and chapter
    coverage, and one entry for each OWASP Top 10:2025 category A01-A10.
    --min-chapters N  warn when fewer than N chapters are listed (default 0).
    --strict   treat WARN findings as failures (exit 1).
    --json     print one JSON object with schema_version, tool and ok.
    --report   print RESULT and exit 0 even when findings exist.

Rules:
    * system must be a non-empty string.
    * asvs.level must be 1, 2 or 3.
    * asvs.chapters must be a non-empty list of V1-V17 with no duplicates.
      --min-chapters N (default 0) reports a thin-coverage WARN below N.
    * controls must be a list with each A01-A10 exactly once, no unknown ids
      and no duplicates.
    * every control needs an owner and a status of mitigate, accept, transfer
      or avoid.
    * mitigate and transfer need an evidence path or http(s) URL. A relative
      path must exist next to the register.
    * accept needs approver and review_by in YYYY-MM-DD form; the date must be
      real. avoid needs no evidence or approver.
    * Only standard-library modules and PyYAML are used. No clock, network or
      randomness; the same register always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: at least one validation failure, or a warning under --strict
    2  invalid input: missing file, unreadable file or malformed YAML
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import yaml

TOOL = "top10-review"
SCHEMA_VERSION = 1

TOP10 = {
    "A01": "Broken Access Control",
    "A02": "Security Misconfiguration",
    "A03": "Software Supply Chain Failures",
    "A04": "Cryptographic Failures",
    "A05": "Injection",
    "A06": "Insecure Design",
    "A07": "Authentication Failures",
    "A08": "Software or Data Integrity Failures",
    "A09": "Security Logging and Alerting Failures",
    "A10": "Mishandling of Exceptional Conditions",
}
CHAPTERS = {f"V{number}" for number in range(1, 18)}
STATUSES = {"mitigate", "accept", "transfer", "avoid"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class InputProblem(Exception):
    """The register cannot be read or parsed."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Register:
    path: str
    system: str
    level: str
    controls: int
    chapters: int
    findings: list[Finding]


def nonnegative_int(raw: str) -> int:
    value = int(raw)
    if value < 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return value


def is_url(value: str) -> bool:
    return value.startswith("http://") or value.startswith("https://")


def valid_date(value: str) -> bool:
    if not DATE_RE.match(value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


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
        raise InputProblem(f"{path}: register must be a YAML mapping")
    return data


def validate(data: dict, path: Path, min_chapters: int) -> Register:
    findings: list[Finding] = []

    system = data.get("system")
    system_name = system.strip() if isinstance(system, str) else ""
    if not system_name:
        findings.append(Finding("missing-system", "FAIL", "system must be a non-empty string"))

    level_raw = None
    chapter_count = 0
    asvs = data.get("asvs")
    if not isinstance(asvs, dict):
        findings.append(Finding("missing-asvs", "FAIL", "asvs must be a mapping with level and chapters"))
    else:
        level_raw = asvs.get("level")
        if type(level_raw) is not int or level_raw not in (1, 2, 3):
            findings.append(Finding("invalid-level", "FAIL", "asvs.level must be 1, 2 or 3"))
        chapters_raw = asvs.get("chapters")
        if not isinstance(chapters_raw, list) or not chapters_raw:
            findings.append(
                Finding("missing-chapters", "FAIL", "asvs.chapters must be a non-empty list")
            )
        else:
            seen_chapters: set[str] = set()
            for raw in chapters_raw:
                if not isinstance(raw, str) or raw not in CHAPTERS:
                    findings.append(
                        Finding(
                            "unknown-chapter",
                            "FAIL",
                            f"unknown ASVS chapter {raw!r}; expected V1-V17",
                        )
                    )
                    continue
                if raw in seen_chapters:
                    findings.append(
                        Finding("duplicate-chapter", "FAIL", f"{raw} is listed more than once")
                    )
                seen_chapters.add(raw)
            chapter_count = len(seen_chapters)
            if min_chapters > 0 and chapter_count < min_chapters:
                findings.append(
                    Finding(
                        "thin-coverage",
                        "WARN",
                        f"{chapter_count} of 17 ASVS chapters are listed; "
                        f"configured minimum {min_chapters}",
                    )
                )

    controls_raw = data.get("controls")
    control_count = 0
    if not isinstance(controls_raw, list) or not controls_raw:
        findings.append(Finding("missing-controls", "FAIL", "controls must be a non-empty list"))
    else:
        control_count = len(controls_raw)
        counts: dict[str, int] = {key: 0 for key in TOP10}
        for item in controls_raw:
            if not isinstance(item, dict):
                findings.append(
                    Finding("control-not-object", "FAIL", "each control must be a mapping")
                )
                continue
            control_id = item.get("id")
            label = control_id if isinstance(control_id, str) else "control"
            if not isinstance(control_id, str) or control_id not in TOP10:
                findings.append(
                    Finding(
                        "unknown-control",
                        "FAIL",
                        f"unknown control id {control_id!r}; expected A01-A10",
                    )
                )
            else:
                counts[control_id] += 1
                if counts[control_id] == 2:
                    findings.append(
                        Finding("duplicate-control", "FAIL", f"{control_id} appears more than once")
                    )

            status = item.get("status")
            if status not in STATUSES:
                findings.append(
                    Finding(
                        "invalid-status",
                        "FAIL",
                        f"{label}: status must be mitigate, accept, transfer or avoid",
                    )
                )
            owner = item.get("owner")
            if not isinstance(owner, str) or not owner.strip():
                findings.append(Finding("missing-owner", "FAIL", f"{label}: owner is required"))

            if status in ("mitigate", "transfer"):
                evidence = item.get("evidence")
                if not isinstance(evidence, str) or not evidence.strip():
                    findings.append(
                        Finding(
                            "missing-evidence",
                            "FAIL",
                            f"{control_id}: status {status} needs an evidence path or URL",
                        )
                    )
                elif not is_url(evidence) and not (path.parent / evidence).exists():
                    findings.append(
                        Finding(
                            "missing-evidence-file",
                            "FAIL",
                            f"{control_id}: evidence file {evidence} does not exist",
                        )
                    )
            elif status == "accept":
                approver = item.get("approver")
                if not isinstance(approver, str) or not approver.strip():
                    findings.append(
                        Finding(
                            "accept-missing-approver",
                            "FAIL",
                            f"{control_id}: accepted risk needs an approver",
                        )
                    )
                review_by = item.get("review_by")
                if not isinstance(review_by, str) or not review_by.strip():
                    findings.append(
                        Finding(
                            "accept-missing-review-by",
                            "FAIL",
                            f"{control_id}: accepted risk needs review_by YYYY-MM-DD",
                        )
                    )
                elif not valid_date(review_by):
                    findings.append(
                        Finding(
                            "invalid-review-by",
                            "FAIL",
                            f"{control_id}: review_by {review_by!r} is not a real YYYY-MM-DD date",
                        )
                    )

        for control_id in TOP10:
            if counts[control_id] == 0:
                findings.append(
                    Finding(
                        "missing-control",
                        "FAIL",
                        f"{control_id} ({TOP10[control_id]}) is missing",
                    )
                )

    level = str(level_raw) if type(level_raw) is int and level_raw in (1, 2, 3) else "?"
    return Register(
        path=str(path),
        system=system_name or "(no system)",
        level=level,
        controls=control_count,
        chapters=chapter_count,
        findings=findings,
    )


def effective(findings: list[Finding], strict: bool) -> list[tuple[Finding, str]]:
    return [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]


def render(register: Register, strict: bool, status: str) -> str:
    items = effective(register.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    first = (
        f"{status}: {Path(register.path).name}: {register.system}, level {register.level}, "
        f"{register.controls} controls, {register.chapters} chapters, "
        f"{fail} fail, {warn} warn"
    )
    lines = [first]
    lines.extend(
        f"{Path(register.path).name}: [{severity}] [{item.rule}] {item.message}"
        for item, severity in items
    )
    return "\n".join(lines)


def payload(register: Register, strict: bool, status: str, min_chapters: int) -> dict:
    items = effective(register.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": register.path,
        "system": register.system,
        "level": register.level,
        "controls": register.controls,
        "chapters": register.chapters,
        "min_chapters": min_chapters,
        "fail": fail,
        "warn": warn,
        "strict": strict,
        "findings": [
            {"rule": item.rule, "severity": severity, "message": item.message}
            for item, severity in items
        ],
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("register", help="YAML register to validate")
    parser.add_argument("--min-chapters", type=nonnegative_int, default=0,
                        help="warn when fewer than N chapters are listed (default 0)")
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.register))
        register = validate(data, Path(args.register), args.min_chapters)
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
        for item in register.findings
    )
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(register, args.strict, status, args.min_chapters), indent=2))
    else:
        print(render(register, args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
