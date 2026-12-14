#!/usr/bin/env python3
"""Compute unit economics and FinOps report fields from one estate export.

Usage:
    python3 scripts/unit_cost.py ESTATE [--min-allocation N]
        [--max-budget-variance N] [--max-unit-cost-increase N] [--json]

    ESTATE is one YAML file with period, currency, cost, allocation, commitment,
    drivers, previous period and services.
    --min-allocation N             gate: allocation rate must be >= N (0..1)
    --max-budget-variance N        gate: (total - budget) / budget must be <= N
    --max-unit-cost-increase N     gate: unit-cost change vs previous must be <= N
    --json                         print one JSON object with schema_version, tool and ok.

Rules:
    * period and currency are non-empty strings.
    * total_cost, budget, requests, tenants and previous requests are positive
      finite numbers. allocated_cost, covered_cost, service cost and usage are
      non-negative finite numbers.
    * savings_pct is a percentage from 0 to 100.
    * allocated_cost cannot exceed total_cost; covered_cost cannot exceed total_cost.
    * previous.cost must be positive so the unit-cost change is defined.
    * services need unique names, non-negative cost and non-negative usage.
    * effective cost is total_cost minus covered_cost * savings_pct / 100.
    * allocation rate, budget variance, commitment coverage, idle spend and the
      unit-cost change are report fields, not standards-mandated targets.
    * an idle service has cost > 0 and usage == 0. It is reported as a WARN
      observation. That classification is this skill's policy.
    * Every gate is optional. With no gate flags the status is RESULT and exit is
      0. With gates, all must be met for PASS; any miss is FAIL.
    * Only standard-library modules and PyYAML are used. No clock, network or
      randomness; the same input always produces the same output.

Exit codes:
    0  RESULT with no gates, or PASS with every gate met
    1  FAIL: at least one gate missed
    2  invalid input: missing file, malformed YAML or an invalid number/shape
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import yaml

TOOL = "unit-cost"
SCHEMA_VERSION = 1


class InputProblem(Exception):
    """The estate cannot be read or does not match the contract."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Report:
    path: str
    period: str
    currency: str
    total: float
    effective: float
    cost_per_request: float
    cost_per_tenant: float
    effective_per_request: float
    allocation_rate: float
    budget_variance: float
    commitment_coverage: float
    idle_spend: float
    unit_cost_change: float
    idle_services: list[dict]
    findings: list[Finding]
    gate_findings: list[str]


def is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def positive(value: object) -> bool:
    return is_number(value) and value > 0


def nonnegative(value: object) -> bool:
    return is_number(value) and value >= 0


def require_mapping(data: dict, key: str, findings: list[Finding]) -> dict:
    value = data.get(key)
    if not isinstance(value, dict):
        findings.append(Finding(f"missing-{key}", "FAIL", f"{key} must be a mapping"))
        return {}
    return value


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
        raise InputProblem(f"{path}: estate must be a YAML mapping")
    return data


def validate(data: dict, path: Path, args: argparse.Namespace) -> Report:
    findings: list[Finding] = []

    period = data.get("period")
    period_value = period.strip() if isinstance(period, str) else ""
    if not period_value:
        findings.append(Finding("missing-period", "FAIL", "period must be a non-empty string"))
    currency = data.get("currency")
    currency_value = currency.strip() if isinstance(currency, str) else ""
    if not currency_value:
        findings.append(Finding("missing-currency", "FAIL", "currency must be a non-empty string"))

    total = data.get("total_cost")
    if not positive(total):
        findings.append(Finding("invalid-total-cost", "FAIL", "total_cost must be a positive number"))
        total = 0.0
    budget = data.get("budget")
    if not positive(budget):
        findings.append(Finding("invalid-budget", "FAIL", "budget must be a positive number"))
        budget = 1.0
    allocated = data.get("allocated_cost")
    if not nonnegative(allocated):
        findings.append(
            Finding("invalid-allocated-cost", "FAIL", "allocated_cost must be a non-negative number")
        )
        allocated = 0.0
    elif total and allocated > total:
        findings.append(
            Finding("allocation-exceeds-total", "FAIL", "allocated_cost cannot exceed total_cost")
        )

    commitment = require_mapping(data, "commitment", findings)
    covered = commitment.get("covered_cost")
    if not nonnegative(covered):
        findings.append(
            Finding("invalid-covered-cost", "FAIL", "commitment.covered_cost must be non-negative")
        )
        covered = 0.0
    elif total and covered > total:
        findings.append(
            Finding(
                "commitment-exceeds-total",
                "FAIL",
                "commitment.covered_cost cannot exceed total_cost",
            )
        )
    savings = commitment.get("savings_pct")
    if not is_number(savings) or not 0 <= savings <= 100:
        findings.append(
            Finding("invalid-savings-pct", "FAIL", "commitment.savings_pct must be 0..100")
        )
        savings = 0.0

    drivers = require_mapping(data, "drivers", findings)
    requests = drivers.get("requests")
    if not positive(requests):
        findings.append(
            Finding("invalid-requests", "FAIL", "drivers.requests must be a positive number")
        )
        requests = 1.0
    tenants = drivers.get("tenants")
    if not positive(tenants):
        findings.append(
            Finding("invalid-tenants", "FAIL", "drivers.tenants must be a positive number")
        )
        tenants = 1.0

    previous = require_mapping(data, "previous", findings)
    previous_cost = previous.get("cost")
    if not positive(previous_cost):
        findings.append(
            Finding("invalid-previous-cost", "FAIL", "previous.cost must be a positive number")
        )
        previous_cost = 1.0
    previous_requests = previous.get("requests")
    if not positive(previous_requests):
        findings.append(
            Finding(
                "invalid-previous-requests",
                "FAIL",
                "previous.requests must be a positive number",
            )
        )
        previous_requests = 1.0

    services_raw = data.get("services")
    services: list[dict] = []
    idle_services: list[dict] = []
    if not isinstance(services_raw, list) or not services_raw:
        findings.append(Finding("missing-services", "FAIL", "services must be a non-empty list"))
    else:
        seen: set[str] = set()
        for index, service in enumerate(services_raw):
            label = f"services[{index}]"
            if not isinstance(service, dict):
                findings.append(Finding("invalid-service", "FAIL", f"{label} must be a mapping"))
                continue
            name = service.get("name")
            if not isinstance(name, str) or not name.strip():
                findings.append(Finding("invalid-service", "FAIL", f"{label}.name is required"))
                name_value = ""
            else:
                name_value = name.strip()
                if name_value in seen:
                    findings.append(
                        Finding("duplicate-service", "FAIL", f"service {name_value} appears more than once")
                    )
                seen.add(name_value)
            cost = service.get("cost")
            usage = service.get("usage")
            if not nonnegative(cost):
                findings.append(
                    Finding("invalid-service-cost", "FAIL", f"{label}.cost must be non-negative")
                )
                cost = 0.0
            if not nonnegative(usage):
                findings.append(
                    Finding("invalid-service-usage", "FAIL", f"{label}.usage must be non-negative")
                )
                usage = 0.0
            if cost > 0 and usage == 0:
                idle = {"name": name_value or label, "cost": cost, "usage": usage}
                idle_services.append(idle)
                findings.append(
                    Finding(
                        "idle-service",
                        "WARN",
                        f"{idle['name']} has cost {cost:.2f} and usage 0; idle is this skill's policy",
                    )
                )
            services.append({"name": name_value, "cost": cost, "usage": usage})

    effective = total - covered * savings / 100
    cost_per_request = total / requests
    cost_per_tenant = total / tenants
    effective_per_request = effective / requests
    allocation_rate = allocated / total if total else 0.0
    budget_variance = (total - budget) / budget if budget else 0.0
    commitment_coverage = covered / total if total else 0.0
    idle_spend = sum(item["cost"] for item in idle_services)
    previous_unit = previous_cost / previous_requests
    unit_cost_change = (cost_per_request - previous_unit) / previous_unit if previous_unit else 0.0

    gate_findings: list[str] = []
    if args.min_allocation is not None and allocation_rate < args.min_allocation:
        gate_findings.append(
            f"allocation_rate {allocation_rate:.3f} < {args.min_allocation:.3f}"
        )
    if args.max_budget_variance is not None and budget_variance > args.max_budget_variance:
        gate_findings.append(
            f"budget_variance {budget_variance:.3f} > {args.max_budget_variance:.3f}"
        )
    if args.max_unit_cost_increase is not None and unit_cost_change > args.max_unit_cost_increase:
        gate_findings.append(
            f"unit_cost_change {unit_cost_change:.3f} > {args.max_unit_cost_increase:.3f}"
        )

    return Report(
        path=str(path),
        period=period_value,
        currency=currency_value,
        total=total,
        effective=effective,
        cost_per_request=cost_per_request,
        cost_per_tenant=cost_per_tenant,
        effective_per_request=effective_per_request,
        allocation_rate=allocation_rate,
        budget_variance=budget_variance,
        commitment_coverage=commitment_coverage,
        idle_spend=idle_spend,
        unit_cost_change=unit_cost_change,
        idle_services=idle_services,
        findings=findings,
        gate_findings=gate_findings,
    )


def has_gates(args: argparse.Namespace) -> bool:
    return any(
        value is not None
        for value in (
            args.min_allocation,
            args.max_budget_variance,
            args.max_unit_cost_increase,
        )
    )


def render(report: Report, status: str) -> str:
    first = (
        f"{status}: {Path(report.path).name}: {report.currency} {report.period}, "
        f"total {report.total:.2f}"
    )
    lines = [
        first,
        f"  effective_cost {report.effective:.2f}",
        f"  cost_per_request {report.cost_per_request:.6f}",
        f"  cost_per_tenant {report.cost_per_tenant:.2f}",
        f"  effective_cost_per_request {report.effective_per_request:.6f}",
        f"  allocation_rate {report.allocation_rate:.3f}",
        f"  budget_variance {report.budget_variance:.3f}",
        f"  commitment_coverage {report.commitment_coverage:.3f}",
        f"  idle_spend {report.idle_spend:.2f}",
        f"  unit_cost_change {report.unit_cost_change:.3f}",
    ]
    lines.extend(f"  [{item.severity}] [{item.rule}] {item.message}" for item in report.findings)
    lines.extend(f"  [gate] {message}" for message in report.gate_findings)
    return "\n".join(lines)


def payload(report: Report, status: str, args: argparse.Namespace) -> dict:
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": report.path,
        "period": report.period,
        "currency": report.currency,
        "metrics": {
            "total_cost": round(report.total, 4),
            "effective_cost": round(report.effective, 4),
            "cost_per_request": round(report.cost_per_request, 6),
            "cost_per_tenant": round(report.cost_per_tenant, 4),
            "effective_cost_per_request": round(report.effective_per_request, 6),
            "allocation_rate": round(report.allocation_rate, 4),
            "budget_variance": round(report.budget_variance, 4),
            "commitment_coverage": round(report.commitment_coverage, 4),
            "idle_spend": round(report.idle_spend, 4),
            "unit_cost_change": round(report.unit_cost_change, 4),
        },
        "idle_services": report.idle_services,
        "gates": {
            "min_allocation": args.min_allocation,
            "max_budget_variance": args.max_budget_variance,
            "max_unit_cost_increase": args.max_unit_cost_increase,
        },
        "gate_findings": report.gate_findings,
    }


def rate(raw: str) -> float:
    value = float(raw)
    if not 0 <= value <= 1:
        raise argparse.ArgumentTypeError("must be between 0 and 1")
    return value


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("estate", help="YAML cost estate")
    parser.add_argument("--min-allocation", type=rate)
    parser.add_argument("--max-budget-variance", type=float)
    parser.add_argument("--max-unit-cost-increase", type=float)
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.estate))
        report = validate(data, Path(args.estate), args)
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

    validation_errors = [item for item in report.findings if item.severity == "FAIL"]
    if validation_errors:
        if args.json:
            print(
                json.dumps(
                    {
                        "schema_version": SCHEMA_VERSION,
                        "tool": TOOL,
                        "ok": False,
                        "status": "ERROR",
                        "error": "; ".join(item.message for item in validation_errors),
                    },
                    indent=2,
                )
            )
        for item in validation_errors:
            print(f"ERROR: {item.rule}: {item.message}", file=sys.stderr)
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
