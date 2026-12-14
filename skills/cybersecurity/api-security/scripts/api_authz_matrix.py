#!/usr/bin/env python3
"""Validate an API authorization and abuse-resistance matrix.

Usage:
    python3 scripts/api_authz_matrix.py MATRIX [--strict] [--json] [--report]

    MATRIX is one YAML file with a service, a policy block and an endpoint list.
    --strict   treat WARN findings as failures (exit 1).
    --json     print one JSON object with schema_version, tool and ok.
    --report   print RESULT and exit 0 even when findings exist.

Rules:
    * service is a non-empty string.
    * policy.sensitive_fields is a non-empty list of field names. An endpoint
      that is writable and accepts one of those fields is mass assignment.
    * every endpoint needs path, methods, auth, object_scope, writable, public
      and signature. A public endpoint needs reason. A public write needs a
      signature (otherwise it fails; a signed public write is a warning).
    * methods must be GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS.
      auth must be none, bearer, api_key, oauth2, mtls or hmac.
      object_scope must be none, user, tenant or global.
      signature must be none, hmac-sha256, jwt, ed25519 or rsa-sha256.
    * an object-id path with object_scope none or global fails.
    * login, token, OTP, writable and expensive endpoints need a positive
      integer rate_limit (requests per minute).
    * the same path and method twice is a duplicate endpoint.
    * a global scope on a bearer or OAuth2 endpoint is a WARN; so is an
      unversioned path and a signed public write.
    * Only standard-library modules and PyYAML are used. No clock, network or
      randomness; the same matrix always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: at least one failure, or a warning under --strict
    2  invalid input: missing file, unreadable file or malformed YAML
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import yaml

TOOL = "api-authz-matrix"
SCHEMA_VERSION = 1

METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
AUTHS = {"none", "bearer", "api_key", "oauth2", "mtls", "hmac"}
SCOPES = {"none", "user", "tenant", "global"}
SIGNATURES = {"none", "hmac-sha256", "jwt", "ed25519", "rsa-sha256"}
SENSITIVE_PATH_RE = re.compile(r"\{[^}]*(?:id|Id|ID|uuid|UUID|key|Key)[^}]*\}")
VERSION_RE = re.compile(r"^/v[0-9]+(?:/|$)")


class InputProblem(Exception):
    """The matrix cannot be read or parsed."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Matrix:
    path: str
    service: str
    endpoints: int
    findings: list[Finding]


def is_positive_int(value: object) -> bool:
    return type(value) is int and value > 0


def endpoint_key(path: str, method: str) -> tuple[str, str]:
    return path, method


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
        raise InputProblem(f"{path}: matrix must be a YAML mapping")
    return data


def validate(data: dict, path: Path) -> Matrix:
    findings: list[Finding] = []

    service = data.get("service")
    service_name = service.strip() if isinstance(service, str) else ""
    if not service_name:
        findings.append(Finding("missing-service", "FAIL", "service must be a non-empty string"))

    sensitive: set[str] = set()
    policy = data.get("policy")
    if not isinstance(policy, dict):
        findings.append(Finding("missing-policy", "FAIL", "policy must be a mapping"))
    else:
        fields = policy.get("sensitive_fields")
        if not isinstance(fields, list) or not fields:
            findings.append(
                Finding(
                    "missing-sensitive-fields",
                    "FAIL",
                    "policy.sensitive_fields must be a non-empty list",
                )
            )
        else:
            for field in fields:
                if not isinstance(field, str) or not field.strip():
                    findings.append(
                        Finding(
                            "invalid-sensitive-field",
                            "FAIL",
                            f"policy.sensitive_fields contains {field!r}",
                        )
                    )
                else:
                    sensitive.add(field)

    endpoints_raw = data.get("endpoints")
    endpoint_count = 0
    if not isinstance(endpoints_raw, list) or not endpoints_raw:
        findings.append(Finding("missing-endpoints", "FAIL", "endpoints must be a non-empty list"))
    else:
        endpoint_count = len(endpoints_raw)
        seen: set[tuple[str, str]] = set()
        for entry in endpoints_raw:
            if not isinstance(entry, dict):
                findings.append(
                    Finding("endpoint-not-object", "FAIL", "each endpoint must be a mapping")
                )
                continue
            raw_path = entry.get("path")
            path_value = raw_path if isinstance(raw_path, str) else ""
            label = path_value or "(no path)"
            if not path_value or not path_value.startswith("/"):
                findings.append(
                    Finding("invalid-path", "FAIL", f"{label}: path must start with /")
                )
            if path_value and not VERSION_RE.match(path_value):
                findings.append(
                    Finding(
                        "unversioned-path",
                        "WARN",
                        f"{path_value}: path has no /vN version prefix",
                    )
                )

            methods = entry.get("methods")
            if not isinstance(methods, list) or not methods:
                findings.append(
                    Finding("invalid-methods", "FAIL", f"{label}: methods must be a non-empty list")
                )
                methods = []
            for method in methods:
                if not isinstance(method, str) or method not in METHODS:
                    findings.append(
                        Finding(
                            "invalid-method",
                            "FAIL",
                            f"{label}: unknown method {method!r}",
                        )
                    )
                elif path_value:
                    key = endpoint_key(path_value, method)
                    if key in seen:
                        findings.append(
                            Finding(
                                "duplicate-endpoint",
                                "FAIL",
                                f"{label} {method} appears more than once",
                            )
                        )
                    seen.add(key)

            auth = entry.get("auth")
            if auth not in AUTHS:
                findings.append(
                    Finding("unknown-auth", "FAIL", f"{label}: unknown auth {auth!r}")
                )
            scope = entry.get("object_scope")
            if scope not in SCOPES:
                findings.append(
                    Finding("unknown-scope", "FAIL", f"{label}: unknown object_scope {scope!r}")
                )
            signature = entry.get("signature")
            if signature not in SIGNATURES:
                findings.append(
                    Finding(
                        "invalid-signature",
                        "FAIL",
                        f"{label}: unknown signature {signature!r}",
                    )
                )
            writable = entry.get("writable")
            if not isinstance(writable, bool):
                findings.append(
                    Finding("invalid-writable", "FAIL", f"{label}: writable must be true or false")
                )
                writable = False
            public = entry.get("public")
            if not isinstance(public, bool):
                findings.append(
                    Finding("invalid-public", "FAIL", f"{label}: public must be true or false")
                )
                public = False

            if public:
                reason = entry.get("reason")
                if not isinstance(reason, str) or not reason.strip():
                    findings.append(
                        Finding(
                            "missing-reason",
                            "FAIL",
                            f"{label}: public endpoint needs a reason",
                        )
                    )
            if auth == "none" and not public:
                findings.append(
                    Finding(
                        "unauthenticated",
                        "FAIL",
                        f"{label}: auth none is only allowed on a public endpoint",
                    )
                )

            if public and writable:
                if signature == "none" or signature not in SIGNATURES:
                    findings.append(
                        Finding(
                            "public-write",
                            "FAIL",
                            f"{label}: public write has no signature",
                        )
                    )
                else:
                    findings.append(
                        Finding(
                            "signed-public-write",
                            "WARN",
                            f"{label}: public write relies on signature {signature}",
                        )
                    )

            if SENSITIVE_PATH_RE.search(path_value) and scope in (None, "none", "global"):
                findings.append(
                    Finding(
                        "object-level-authz",
                        "FAIL",
                        f"{label}: object id with object_scope {scope!r}",
                    )
                )
            if scope == "global" and auth in ("bearer", "oauth2"):
                findings.append(
                    Finding(
                        "broad-scope",
                        "WARN",
                        f"{label}: global scope on a user-facing {auth} endpoint",
                    )
                )

            if writable:
                request_fields = entry.get("request_fields")
                if isinstance(request_fields, list):
                    exposed = sorted(
                        field
                        for field in request_fields
                        if isinstance(field, str) and field in sensitive
                    )
                    if exposed:
                        findings.append(
                            Finding(
                                "mass-assignment",
                                "FAIL",
                                f"{label}: writable sensitive fields {', '.join(exposed)}",
                            )
                        )
                elif request_fields is not None:
                    findings.append(
                        Finding(
                            "invalid-request-fields",
                            "FAIL",
                            f"{label}: request_fields must be a list",
                        )
                    )

            expensive = entry.get("expensive", False)
            if not isinstance(expensive, bool):
                findings.append(
                    Finding("invalid-expensive", "FAIL", f"{label}: expensive must be true or false")
                )
                expensive = False
            needs_limit = (
                writable
                or expensive
                or bool(re.search(r"(?:login|token|otp)", path_value, re.I))
            )
            rate_limit = entry.get("rate_limit")
            if needs_limit and rate_limit is None:
                findings.append(
                    Finding(
                        "missing-rate-limit",
                        "FAIL",
                        f"{label}: write, login, token, OTP or expensive endpoint needs rate_limit",
                    )
                )
            elif rate_limit is not None and not is_positive_int(rate_limit):
                findings.append(
                    Finding(
                        "invalid-rate-limit",
                        "FAIL",
                        f"{label}: rate_limit must be a positive integer",
                    )
                )

    return Matrix(
        path=str(path),
        service=service_name or "(no service)",
        endpoints=endpoint_count,
        findings=findings,
    )


def effective(findings: list[Finding], strict: bool) -> list[tuple[Finding, str]]:
    return [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]


def render(matrix: Matrix, strict: bool, status: str) -> str:
    items = effective(matrix.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    first = (
        f"{status}: {Path(matrix.path).name}: {matrix.service}, "
        f"{matrix.endpoints} endpoints, {fail} fail, {warn} warn"
    )
    lines = [first]
    lines.extend(
        f"{Path(matrix.path).name}: [{severity}] [{item.rule}] {item.message}"
        for item, severity in items
    )
    return "\n".join(lines)


def payload(matrix: Matrix, strict: bool, status: str) -> dict:
    items = effective(matrix.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": matrix.path,
        "service": matrix.service,
        "endpoints": matrix.endpoints,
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
    parser.add_argument("matrix", help="YAML authorization matrix")
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.matrix))
        matrix = validate(data, Path(args.matrix))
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
        for item in matrix.findings
    )
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(matrix, args.strict, status), indent=2))
    else:
        print(render(matrix, args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
