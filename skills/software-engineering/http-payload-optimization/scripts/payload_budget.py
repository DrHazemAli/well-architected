#!/usr/bin/env python3
"""Check an HTTP page payload plan against budgets supplied in the manifest.

Usage:
    python3 scripts/payload_budget.py MANIFEST [--strict] [--json] [--report]

    MANIFEST is one JSON file with page, budgets and routes.
    --strict   treat WARN findings as failures (exit 1).
    --json     print one JSON object with schema_version, tool and ok.
    --report   print RESULT and exit 0 even when findings exist.

Rules:
    * page is a non-empty string.
    * budgets has positive headers_bytes, body_bytes, requests and total_bytes.
      Every limit comes from this manifest; there are no built-in byte limits.
    * every route has a unique name, method, non-negative header/body bytes,
      positive requests, a compression value, a content type, a cache value and
      a static flag.
    * a route header over budgets.headers_bytes fails; a route body over
      budgets.body_bytes fails; total requests over budgets.requests fails;
      total transferred bytes over budgets.total_bytes fails.
    * transferred body is compressed_body_bytes when compression is not none
      and the field is present; otherwise body_bytes.
    * WARN is policy: text content with compression none, compression that does
      not reduce size, and a static route with cache none. WARN passes by default
      and fails only with --strict.
    * No clock, network, randomness or third-party packages; the same manifest
      always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: a budget or value failure, or a WARN under --strict
    2  invalid input: missing file, malformed JSON or a non-numeric field
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

TOOL = "payload-budget"
SCHEMA_VERSION = 1

COMPRESSIONS = {"none", "gzip", "brotli", "zstd"}
CACHES = {"none", "public", "private", "no-store"}
TEXT_MARKERS = ("text/", "json", "xml", "javascript", "html", "css", "csv")


class InputProblem(Exception):
    """The manifest cannot be read or does not match the contract."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Report:
    path: str
    page: str
    routes: int
    total_requests: float
    total_bytes: float
    findings: list[Finding]


def is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def read_number(value: object, label: str, *, positive: bool = False) -> float:
    if not is_number(value):
        raise InputProblem(f"{label} must be a number")
    number = float(value)
    if positive and number <= 0:
        return number
    return number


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
        raise InputProblem(f"{path}: manifest must be a JSON object")
    return data


def is_text(content_type: str) -> bool:
    lowered = content_type.lower()
    return any(marker in lowered for marker in TEXT_MARKERS)


def validate(data: dict, path: Path) -> Report:
    findings: list[Finding] = []

    page = data.get("page")
    page_value = page.strip() if isinstance(page, str) else ""
    if not page_value:
        findings.append(Finding("missing-page", "FAIL", "page must be a non-empty string"))

    budgets = data.get("budgets")
    if not isinstance(budgets, dict):
        raise InputProblem("budgets must be an object")
    limits: dict[str, float] = {}
    for key in ("headers_bytes", "body_bytes", "requests", "total_bytes"):
        if key not in budgets:
            raise InputProblem(f"budgets.{key} is required")
        value = read_number(budgets[key], f"budgets.{key}", positive=True)
        if value <= 0:
            findings.append(
                Finding("invalid-budget", "FAIL", f"budgets.{key} must be positive")
            )
            value = 1.0
        limits[key] = value

    routes_raw = data.get("routes")
    if not isinstance(routes_raw, list) or not routes_raw:
        raise InputProblem("routes must be a non-empty list")

    total_requests = 0.0
    total_bytes = 0.0
    seen: set[str] = set()

    for index, route in enumerate(routes_raw):
        label = f"routes[{index}]"
        if not isinstance(route, dict):
            raise InputProblem(f"{label} must be an object")
        name = route.get("name")
        if not isinstance(name, str) or not name.strip():
            findings.append(Finding("missing-route-name", "FAIL", f"{label}.name is required"))
            name_value = label
        else:
            name_value = name.strip()
            if name_value in seen:
                findings.append(
                    Finding("duplicate-route", "FAIL", f"route {name_value} appears more than once")
                )
            seen.add(name_value)

        method = route.get("method")
        if not isinstance(method, str) or not method.strip():
            findings.append(Finding("missing-method", "FAIL", f"{name_value}: method is required"))

        headers = read_number(route.get("headers_bytes"), f"{name_value}.headers_bytes")
        body = read_number(route.get("body_bytes"), f"{name_value}.body_bytes")
        requests = read_number(route.get("requests"), f"{name_value}.requests", positive=True)
        if not isinstance(route.get("requests"), int) or isinstance(route.get("requests"), bool):
            raise InputProblem(f"{name_value}.requests must be an integer")
        if headers < 0:
            findings.append(Finding("invalid-value", "FAIL", f"{name_value}: headers_bytes is negative"))
            headers = 0.0
        if body < 0:
            findings.append(Finding("invalid-value", "FAIL", f"{name_value}: body_bytes is negative"))
            body = 0.0
        if requests <= 0:
            findings.append(Finding("invalid-value", "FAIL", f"{name_value}: requests must be positive"))
            requests = 1.0

        compressed = route.get("compressed_body_bytes")
        if compressed is not None:
            compressed = read_number(compressed, f"{name_value}.compressed_body_bytes")
            if compressed < 0:
                findings.append(
                    Finding("invalid-value", "FAIL", f"{name_value}: compressed_body_bytes is negative")
                )
                compressed = 0.0

        compression = route.get("compression")
        if compression not in COMPRESSIONS:
            findings.append(
                Finding("invalid-compression", "FAIL", f"{name_value}: unknown compression {compression!r}")
            )
        content_type = route.get("content_type")
        if not isinstance(content_type, str) or not content_type.strip():
            findings.append(
                Finding("missing-content-type", "FAIL", f"{name_value}: content_type is required")
            )
            content_type = ""
        cache = route.get("cache")
        if cache not in CACHES:
            findings.append(
                Finding("invalid-cache", "FAIL", f"{name_value}: unknown cache {cache!r}")
            )
        static = route.get("static")
        if not isinstance(static, bool):
            findings.append(Finding("invalid-static", "FAIL", f"{name_value}: static must be true or false"))
            static = False

        if headers > limits["headers_bytes"]:
            findings.append(
                Finding(
                    "header-budget",
                    "FAIL",
                    f"{name_value}: {headers:.0f} header bytes > {limits['headers_bytes']:.0f}",
                )
            )
        if body > limits["body_bytes"]:
            findings.append(
                Finding(
                    "body-budget",
                    "FAIL",
                    f"{name_value}: {body:.0f} body bytes > {limits['body_bytes']:.0f}",
                )
            )

        transferred = compressed if compression != "none" and compressed is not None else body
        total_requests += requests
        total_bytes += (headers + transferred) * requests

        if is_text(content_type) and compression == "none":
            findings.append(
                Finding(
                    "text-uncompressed",
                    "WARN",
                    f"{name_value}: text content has compression none (policy)",
                )
            )
        if (
            compression != "none"
            and compressed is not None
            and compressed >= body
        ):
            findings.append(
                Finding(
                    "compression-no-gain",
                    "WARN",
                    f"{name_value}: compressed size {compressed:.0f} is not below body {body:.0f} (policy)",
                )
            )
        if static and cache == "none":
            findings.append(
                Finding(
                    "static-uncached",
                    "WARN",
                    f"{name_value}: static content has cache none (policy)",
                )
            )

    if total_requests > limits["requests"]:
        findings.append(
            Finding(
                "request-budget",
                "FAIL",
                f"{total_requests:.0f} requests > {limits['requests']:.0f}",
            )
        )
    if total_bytes > limits["total_bytes"]:
        findings.append(
            Finding(
                "total-budget",
                "FAIL",
                f"{total_bytes:.0f} transferred bytes > {limits['total_bytes']:.0f}",
            )
        )

    return Report(
        path=str(path),
        page=page_value or "(no page)",
        routes=len(routes_raw),
        total_requests=total_requests,
        total_bytes=total_bytes,
        findings=findings,
    )


def effective(findings: list[Finding], strict: bool) -> list[tuple[Finding, str]]:
    return [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]


def render(report: Report, strict: bool, status: str) -> str:
    items = effective(report.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    first = (
        f"{status}: {Path(report.path).name}: {report.page}, {report.routes} routes, "
        f"{report.total_requests:.0f} requests, {report.total_bytes:.0f} bytes, "
        f"{fail} fail, {warn} warn"
    )
    lines = [first]
    lines.extend(
        f"{Path(report.path).name}: [{severity}] [{item.rule}] {item.message}"
        for item, severity in items
    )
    return "\n".join(lines)


def payload(report: Report, strict: bool, status: str) -> dict:
    items = effective(report.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": report.path,
        "page": report.page,
        "routes": report.routes,
        "total_requests": round(report.total_requests, 4),
        "total_bytes": round(report.total_bytes, 4),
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
    parser.add_argument("manifest", help="JSON payload manifest")
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.manifest))
        report = validate(data, Path(args.manifest))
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
        for item in report.findings
    )
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(report, args.strict, status), indent=2))
    else:
        print(render(report, args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
