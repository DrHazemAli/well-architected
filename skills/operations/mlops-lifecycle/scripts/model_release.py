#!/usr/bin/env python3
"""Validate one evidence-backed model release manifest.

Usage:
    python3 scripts/model_release.py MANIFEST [--strict] [--json] [--report]

    MANIFEST is one YAML file with model, data, evaluation, approvals and rollback.
    --strict   treat WARN findings as failures (exit 1).
    --json     print one JSON object with schema_version, tool and ok.
    --report   print RESULT and exit 0 even when findings exist.

Rules:
    * model needs name, an immutable SemVer version, registry, a 64-hex sha256 and
      a model card path. `latest` and other moving labels are rejected.
    * data needs dataset, snapshot, a 64-hex sha256 and a lineage path that exists.
    * evaluation needs suite, run_id, an evidence path that exists, and a non-empty
      metrics list. Every metric has a numeric value and min; value must be >= min.
      Metric minima come from the manifest; this tool invents none.
    * approvals need a model-owner and a reviewer with distinct names and real
      YYYY-MM-DD dates. This two-approval rule is this skill's policy.
    * rollback needs a different valid version and a 64-hex sha256.
    * A missing model card is a WARN (policy); a declared card path that does not
      exist is a FAIL. Under --strict the WARN becomes a failure.
    * Only standard-library modules and PyYAML are used. No clock, network or
      randomness; the same manifest always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: a validation failure, or the model-card warning under --strict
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

TOOL = "model-release"
SCHEMA_VERSION = 1

MOVING = {"latest", "current", "head", "main", "master", "stable", "snapshot", "nightly", "dev"}
SEMVER_RE = re.compile(r"^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$")
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ROLES = {"model-owner", "reviewer"}


class InputProblem(Exception):
    """The manifest cannot be read or parsed."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Release:
    path: str
    name: str
    version: str
    metrics: int
    approvals: int
    findings: list[Finding]


def is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def norm_version(value: str) -> str:
    return value[1:] if value.startswith("v") else value


def valid_date(value: object) -> bool:
    if not isinstance(value, str) or not DATE_RE.match(value):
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
        raise InputProblem(f"{path}: manifest must be a YAML mapping")
    return data


def require_mapping(data: dict, key: str, findings: list[Finding]) -> dict:
    value = data.get(key)
    if not isinstance(value, dict):
        findings.append(Finding(f"missing-{key}", "FAIL", f"{key} must be a mapping"))
        return {}
    return value


def validate(data: dict, path: Path) -> Release:
    findings: list[Finding] = []

    model = require_mapping(data, "model", findings)
    name = model.get("name")
    name_value = name.strip() if isinstance(name, str) else ""
    if not name_value:
        findings.append(Finding("missing-model-name", "FAIL", "model.name is required"))

    version = model.get("version")
    version_value = version if isinstance(version, str) else ""
    if not version_value:
        findings.append(Finding("missing-version", "FAIL", "model.version is required"))
    elif version_value.lower() in MOVING:
        findings.append(
            Finding("moving-version", "FAIL", f"model.version {version_value!r} is a moving label")
        )
    elif not SEMVER_RE.match(version_value):
        findings.append(
            Finding("invalid-version", "FAIL", f"model.version {version_value!r} is not immutable SemVer")
        )

    registry = model.get("registry")
    if not isinstance(registry, str) or not registry.strip():
        findings.append(Finding("missing-registry", "FAIL", "model.registry is required"))
    model_sha = model.get("sha256")
    if not isinstance(model_sha, str) or not SHA256_RE.match(model_sha):
        findings.append(Finding("invalid-model-sha256", "FAIL", "model.sha256 must be 64 hex chars"))

    card = model.get("model_card")
    if not isinstance(card, str) or not card.strip():
        findings.append(
            Finding(
                "missing-model-card",
                "WARN",
                "model.model_card is not set; a model card is this skill's policy",
            )
        )
    elif not (path.parent / card).is_file():
        findings.append(
            Finding("missing-card-file", "FAIL", f"model card {card} does not exist")
        )

    data_section = require_mapping(data, "data", findings)
    dataset = data_section.get("dataset")
    if not isinstance(dataset, str) or not dataset.strip():
        findings.append(Finding("missing-dataset", "FAIL", "data.dataset is required"))
    snapshot = data_section.get("snapshot")
    if not isinstance(snapshot, str) or not snapshot.strip():
        findings.append(Finding("missing-snapshot", "FAIL", "data.snapshot is required"))
    data_sha = data_section.get("sha256")
    if not isinstance(data_sha, str) or not SHA256_RE.match(data_sha):
        findings.append(Finding("invalid-data-sha256", "FAIL", "data.sha256 must be 64 hex chars"))
    lineage = data_section.get("lineage")
    if not isinstance(lineage, str) or not lineage.strip():
        findings.append(Finding("missing-lineage", "FAIL", "data.lineage is required"))
    elif not (path.parent / lineage).is_file():
        findings.append(
            Finding("missing-lineage-file", "FAIL", f"lineage file {lineage} does not exist")
        )

    evaluation = require_mapping(data, "evaluation", findings)
    suite = evaluation.get("suite")
    if not isinstance(suite, str) or not suite.strip():
        findings.append(Finding("missing-evaluation-suite", "FAIL", "evaluation.suite is required"))
    run_id = evaluation.get("run_id")
    if not isinstance(run_id, str) or not run_id.strip():
        findings.append(Finding("missing-run-id", "FAIL", "evaluation.run_id is required"))
    evidence = evaluation.get("evidence")
    if not isinstance(evidence, str) or not evidence.strip():
        findings.append(
            Finding("missing-evaluation-evidence", "FAIL", "evaluation.evidence is required")
        )
    elif not (path.parent / evidence).is_file():
        findings.append(
            Finding("missing-evidence-file", "FAIL", f"evaluation evidence {evidence} does not exist")
        )

    metrics_raw = evaluation.get("metrics")
    metric_count = 0
    if not isinstance(metrics_raw, list) or not metrics_raw:
        findings.append(Finding("missing-metrics", "FAIL", "evaluation.metrics must be non-empty"))
    else:
        metric_count = len(metrics_raw)
        seen_metrics: set[str] = set()
        for index, metric in enumerate(metrics_raw):
            label = f"metrics[{index}]"
            if not isinstance(metric, dict):
                findings.append(Finding("invalid-metric", "FAIL", f"{label} must be a mapping"))
                continue
            metric_name = metric.get("name")
            if not isinstance(metric_name, str) or not metric_name.strip():
                findings.append(Finding("invalid-metric", "FAIL", f"{label}.name is required"))
            elif metric_name in seen_metrics:
                findings.append(
                    Finding("duplicate-metric", "FAIL", f"metric {metric_name} appears more than once")
                )
            else:
                seen_metrics.add(metric_name)
            value = metric.get("value")
            minimum = metric.get("min")
            if not is_number(value) or not is_number(minimum):
                findings.append(
                    Finding("invalid-metric", "FAIL", f"{label} needs numeric value and min")
                )
            elif value < minimum:
                findings.append(
                    Finding(
                        "metric-below-min",
                        "FAIL",
                        f"{metric_name or label}: value {value} < min {minimum}",
                    )
                )

    approvals_raw = data.get("approvals")
    approval_count = 0
    if not isinstance(approvals_raw, list) or not approvals_raw:
        findings.append(Finding("missing-approvals", "FAIL", "approvals must be non-empty"))
    else:
        approval_count = len(approvals_raw)
        roles: set[str] = set()
        names: set[str] = set()
        for index, approval in enumerate(approvals_raw):
            label = f"approvals[{index}]"
            if not isinstance(approval, dict):
                findings.append(Finding("invalid-approval", "FAIL", f"{label} must be a mapping"))
                continue
            role = approval.get("role")
            if role not in ROLES:
                findings.append(
                    Finding("unknown-approval-role", "FAIL", f"{label}: unknown role {role!r}")
                )
            else:
                roles.add(role)
            approver = approval.get("name")
            if not isinstance(approver, str) or not approver.strip():
                findings.append(Finding("invalid-approval", "FAIL", f"{label}.name is required"))
            elif approver in names:
                findings.append(
                    Finding("duplicate-approver", "FAIL", f"approver {approver} appears more than once")
                )
            else:
                names.add(approver)
            if not valid_date(approval.get("date")):
                findings.append(
                    Finding("invalid-approval-date", "FAIL", f"{label}.date must be YYYY-MM-DD")
                )
        if "model-owner" not in roles:
            findings.append(Finding("missing-model-owner", "FAIL", "an approval role model-owner is required"))
        if "reviewer" not in roles:
            findings.append(Finding("missing-reviewer", "FAIL", "an approval role reviewer is required"))

    rollback = require_mapping(data, "rollback", findings)
    target = rollback.get("target_version")
    target_value = target if isinstance(target, str) else ""
    if not target_value:
        findings.append(Finding("missing-rollback-version", "FAIL", "rollback.target_version is required"))
    elif version_value and norm_version(target_value) == norm_version(version_value):
        findings.append(
            Finding("rollback-same-version", "FAIL", "rollback target must differ from model.version")
        )
    elif target_value.lower() in MOVING or not SEMVER_RE.match(target_value):
        findings.append(
            Finding("invalid-rollback-version", "FAIL", f"rollback target {target_value!r} is not immutable SemVer")
        )
    rollback_sha = rollback.get("sha256")
    if not isinstance(rollback_sha, str) or not SHA256_RE.match(rollback_sha):
        findings.append(
            Finding("invalid-rollback-sha256", "FAIL", "rollback.sha256 must be 64 hex chars")
        )

    return Release(
        path=str(path),
        name=name_value or "(no model)",
        version=version_value or "(no version)",
        metrics=metric_count,
        approvals=approval_count,
        findings=findings,
    )


def effective(findings: list[Finding], strict: bool) -> list[tuple[Finding, str]]:
    return [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]


def render(release: Release, strict: bool, status: str) -> str:
    items = effective(release.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    first = (
        f"{status}: {Path(release.path).name}: {release.name} {release.version}, "
        f"{release.metrics} metrics, {release.approvals} approvals, {fail} fail, {warn} warn"
    )
    lines = [first]
    lines.extend(
        f"{Path(release.path).name}: [{severity}] [{item.rule}] {item.message}"
        for item, severity in items
    )
    return "\n".join(lines)


def payload(release: Release, strict: bool, status: str) -> dict:
    items = effective(release.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": release.path,
        "model": release.name,
        "version": release.version,
        "metrics": release.metrics,
        "approvals": release.approvals,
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
    parser.add_argument("manifest", help="YAML model release manifest")
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.manifest))
        release = validate(data, Path(args.manifest))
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
        for item in release.findings
    )
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(release, args.strict, status), indent=2))
    else:
        print(render(release, args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
