#!/usr/bin/env python3
"""Compute DORA software delivery metrics from a deployment and incident export.

Usage:
    python3 scripts/dora_metrics.py DATA [--min-deploy-frequency N]
        [--max-lead-time-hours N] [--max-change-failure-rate N]
        [--max-recovery-hours N] [--max-rework-rate N] [--json]

    DATA is one JSON file with a window, deployments and incidents.
    --min-deploy-frequency N       gate: deployments per day must be >= N
    --max-lead-time-hours N        gate: median change lead time must be <= N
    --max-change-failure-rate N    gate: change fail rate must be <= N (0..1)
    --max-recovery-hours N        gate: median failed-deployment recovery <= N
    --max-rework-rate N            gate: rework rate must be <= N (0..1)
    --json                         print one JSON object with schema_version, tool and ok.

Rules:
    * The window is taken from the data, not from the clock. from and to are ISO
      timestamps; to must be later than from.
    * Deployments need unique id, committed_at, deployed_at, failed and rework.
      committed_at must not be after deployed_at, and both must be inside the window.
    * Incidents need id, deployment_id, detected_at and resolved_at. The deployment
      must exist, the incident must follow the deployment, resolved_at must not be
      before detected_at, and both timestamps must be inside the window.
    * Deployment frequency is deployments per day over the window.
    * Change lead time is deployed_at - committed_at; the report uses the median.
    * Change fail rate is the share of deployments that failed or have a linked
      incident. A deployment is counted once.
    * Failed-deployment recovery time is the median detected_at -> resolved_at for
      incidents linked to a deployment with failed: true. It is null when none exist.
    * Rework rate is the share of deployments with rework: true.
    * Every gate is optional. With no gate flags the report is RESULT and exits 0.
      With gates, a met set is PASS and a missed set is FAIL.
    * Only the Python standard library is used. No clock, network or randomness;
      the same input always produces the same output.

Exit codes:
    0  RESULT with no gates, or PASS with every gate met
    1  FAIL: at least one gate missed
    2  invalid input: missing file, malformed JSON or a timestamp/schema error
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

TOOL = "dora-metrics"
SCHEMA_VERSION = 1


class InputProblem(Exception):
    """The export cannot be read or does not match the contract."""


@dataclass(frozen=True)
class Deployment:
    id: str
    committed_at: datetime
    deployed_at: datetime
    failed: bool
    rework: bool


@dataclass(frozen=True)
class Incident:
    id: str
    deployment_id: str
    detected_at: datetime
    resolved_at: datetime


@dataclass
class Report:
    path: str
    start: datetime
    end: datetime
    deployments: int
    incidents: int
    frequency: float
    lead_hours: float
    failure_rate: float
    recovery_hours: float | None
    rework_rate: float
    gate_findings: list[str]


def parse_time(value: object, label: str) -> datetime:
    if not isinstance(value, str) or not value.strip():
        raise InputProblem(f"{label}: missing timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise InputProblem(f"{label}: invalid timestamp {value!r}") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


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
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise InputProblem(f"{path}: not valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem(f"{path}: data must be a JSON object")
    return data


def parse_deployments(raw: object, start: datetime, end: datetime) -> list[Deployment]:
    if not isinstance(raw, list) or not raw:
        raise InputProblem("deployments must be a non-empty list")
    result: list[Deployment] = []
    seen: set[str] = set()
    for index, item in enumerate(raw):
        label = f"deployments[{index}]"
        if not isinstance(item, dict):
            raise InputProblem(f"{label}: must be an object")
        identifier = item.get("id")
        if not isinstance(identifier, str) or not identifier.strip():
            raise InputProblem(f"{label}: id must be a non-empty string")
        if identifier in seen:
            raise InputProblem(f"{label}: duplicate deployment id {identifier!r}")
        seen.add(identifier)
        committed = parse_time(item.get("committed_at"), f"{label}.committed_at")
        deployed = parse_time(item.get("deployed_at"), f"{label}.deployed_at")
        if deployed < committed:
            raise InputProblem(f"{label}: deployed_at is before committed_at")
        for name, moment in (("committed_at", committed), ("deployed_at", deployed)):
            if not start <= moment <= end:
                raise InputProblem(f"{label}.{name}: outside the window")
        failed = item.get("failed")
        rework = item.get("rework")
        if not isinstance(failed, bool):
            raise InputProblem(f"{label}.failed: must be true or false")
        if not isinstance(rework, bool):
            raise InputProblem(f"{label}.rework: must be true or false")
        result.append(Deployment(identifier, committed, deployed, failed, rework))
    return result


def parse_incidents(raw: object, deployments: dict[str, Deployment], start: datetime, end: datetime) -> list[Incident]:
    if not isinstance(raw, list):
        raise InputProblem("incidents must be a list")
    result: list[Incident] = []
    seen: set[str] = set()
    for index, item in enumerate(raw):
        label = f"incidents[{index}]"
        if not isinstance(item, dict):
            raise InputProblem(f"{label}: must be an object")
        identifier = item.get("id")
        if not isinstance(identifier, str) or not identifier.strip():
            raise InputProblem(f"{label}: id must be a non-empty string")
        if identifier in seen:
            raise InputProblem(f"{label}: duplicate incident id {identifier!r}")
        seen.add(identifier)
        deployment_id = item.get("deployment_id")
        if not isinstance(deployment_id, str) or deployment_id not in deployments:
            raise InputProblem(f"{label}.deployment_id: unknown deployment {deployment_id!r}")
        detected = parse_time(item.get("detected_at"), f"{label}.detected_at")
        resolved = parse_time(item.get("resolved_at"), f"{label}.resolved_at")
        if resolved < detected:
            raise InputProblem(f"{label}: resolved_at is before detected_at")
        if detected < deployments[deployment_id].deployed_at:
            raise InputProblem(f"{label}: incident is before its deployment")
        for name, moment in (("detected_at", detected), ("resolved_at", resolved)):
            if not start <= moment <= end:
                raise InputProblem(f"{label}.{name}: outside the window")
        result.append(Incident(identifier, deployment_id, detected, resolved))
    return result


def build_report(data: dict, path: Path, args: argparse.Namespace) -> Report:
    window = data.get("window")
    if not isinstance(window, dict):
        raise InputProblem("window must be an object with from and to")
    start = parse_time(window.get("from"), "window.from")
    end = parse_time(window.get("to"), "window.to")
    if end <= start:
        raise InputProblem("window.to must be after window.from")
    deployments = parse_deployments(data.get("deployments"), start, end)
    incidents = parse_incidents(data.get("incidents", []), {item.id: item for item in deployments}, start, end)

    days = (end - start).total_seconds() / 86400
    frequency = len(deployments) / days
    lead_hours = statistics.median(
        (item.deployed_at - item.committed_at).total_seconds() / 3600 for item in deployments
    )
    failed_ids = {item.id for item in deployments if item.failed}
    incident_ids = {item.deployment_id for item in incidents}
    failure_rate = len(failed_ids | incident_ids) / len(deployments)
    recovery = [
        (item.resolved_at - item.detected_at).total_seconds() / 3600
        for item in incidents
        if item.deployment_id in failed_ids
    ]
    recovery_hours = statistics.median(recovery) if recovery else None
    rework_rate = sum(1 for item in deployments if item.rework) / len(deployments)

    gate_findings: list[str] = []
    if args.min_deploy_frequency is not None and frequency < args.min_deploy_frequency:
        gate_findings.append(
            f"deployment_frequency_per_day {frequency:.3f} < {args.min_deploy_frequency:.3f}"
        )
    if args.max_lead_time_hours is not None and lead_hours > args.max_lead_time_hours:
        gate_findings.append(
            f"median_change_lead_time_hours {lead_hours:.3f} > {args.max_lead_time_hours:.3f}"
        )
    if args.max_change_failure_rate is not None and failure_rate > args.max_change_failure_rate:
        gate_findings.append(
            f"change_fail_rate {failure_rate:.3f} > {args.max_change_failure_rate:.3f}"
        )
    if args.max_recovery_hours is not None:
        if recovery_hours is None:
            gate_findings.append("median_failed_deployment_recovery_hours is unavailable")
        elif recovery_hours > args.max_recovery_hours:
            gate_findings.append(
                f"median_failed_deployment_recovery_hours {recovery_hours:.3f} > "
                f"{args.max_recovery_hours:.3f}"
            )
    if args.max_rework_rate is not None and rework_rate > args.max_rework_rate:
        gate_findings.append(f"rework_rate {rework_rate:.3f} > {args.max_rework_rate:.3f}")

    return Report(
        path=str(path),
        start=start,
        end=end,
        deployments=len(deployments),
        incidents=len(incidents),
        frequency=frequency,
        lead_hours=lead_hours,
        failure_rate=failure_rate,
        recovery_hours=recovery_hours,
        rework_rate=rework_rate,
        gate_findings=gate_findings,
    )


def has_gates(args: argparse.Namespace) -> bool:
    return any(
        value is not None
        for value in (
            args.min_deploy_frequency,
            args.max_lead_time_hours,
            args.max_change_failure_rate,
            args.max_recovery_hours,
            args.max_rework_rate,
        )
    )


def render(report: Report, status: str) -> str:
    days = (report.end - report.start).total_seconds() / 86400
    recovery = "null" if report.recovery_hours is None else f"{report.recovery_hours:.3f}"
    first = f"{status}: {Path(report.path).name}: {report.deployments} deployments, {days:.1f} days"
    lines = [
        first,
        f"  deployment_frequency_per_day {report.frequency:.3f}",
        f"  median_change_lead_time_hours {report.lead_hours:.3f}",
        f"  change_fail_rate {report.failure_rate:.3f}",
        f"  median_failed_deployment_recovery_hours {recovery}",
        f"  rework_rate {report.rework_rate:.3f}",
    ]
    lines.extend(f"  [gate] {message}" for message in report.gate_findings)
    return "\n".join(lines)


def payload(report: Report, status: str, args: argparse.Namespace) -> dict:
    days = (report.end - report.start).total_seconds() / 86400
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": report.path,
        "window": {
            "from": report.start.isoformat(),
            "to": report.end.isoformat(),
            "days": round(days, 4),
        },
        "deployments": report.deployments,
        "incidents": report.incidents,
        "metrics": {
            "deployment_frequency_per_day": round(report.frequency, 4),
            "median_change_lead_time_hours": round(report.lead_hours, 4),
            "change_fail_rate": round(report.failure_rate, 4),
            "median_failed_deployment_recovery_hours": (
                None if report.recovery_hours is None else round(report.recovery_hours, 4)
            ),
            "rework_rate": round(report.rework_rate, 4),
        },
        "gates": {
            "min_deploy_frequency": args.min_deploy_frequency,
            "max_lead_time_hours": args.max_lead_time_hours,
            "max_change_failure_rate": args.max_change_failure_rate,
            "max_recovery_hours": args.max_recovery_hours,
            "max_rework_rate": args.max_rework_rate,
        },
        "gate_findings": report.gate_findings,
    }


def nonnegative_float(raw: str) -> float:
    value = float(raw)
    if value < 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return value


def rate(raw: str) -> float:
    value = float(raw)
    if not 0 <= value <= 1:
        raise argparse.ArgumentTypeError("must be between 0 and 1")
    return value


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("data", help="JSON export with window, deployments and incidents")
    parser.add_argument("--min-deploy-frequency", type=nonnegative_float)
    parser.add_argument("--max-lead-time-hours", type=nonnegative_float)
    parser.add_argument("--max-change-failure-rate", type=rate)
    parser.add_argument("--max-recovery-hours", type=nonnegative_float)
    parser.add_argument("--max-rework-rate", type=rate)
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.data))
        report = build_report(data, Path(args.data), args)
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

    if not has_gates(args):
        status = "RESULT"
    elif report.gate_findings:
        status = "FAIL"
    else:
        status = "PASS"
    if args.json:
        print(json.dumps(payload(report, status, args), indent=2))
    else:
        print(render(report, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
