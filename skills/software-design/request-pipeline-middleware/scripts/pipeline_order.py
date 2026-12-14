#!/usr/bin/env python3
"""Check the order of an HTTP request pipeline (middleware, filters) by the role of each stage.

Usage:
    python3 scripts/pipeline_order.py PIPELINE.yaml [--json]
    python3 scripts/pipeline_order.py --roles

Input: a YAML (or JSON) file listing the pipeline in request order (first = outermost, runs first
on the request and last on the response):

    name: orders-api
    pipeline:
      - name: UseExceptionHandler     # your framework's name for the stage
        role: exception-handling      # one of the roles below
      - name: UseRouting
        role: routing
      - name: UseRateLimiter
        role: rate-limiting
        scope: endpoint               # rate-limiting only: endpoint (per-endpoint policies) | global
      - name: MapControllers
        role: endpoint

Roles (framework-neutral; ASP.NET Core names in brackets):
  exception-handling   turns exceptions into error responses [UseExceptionHandler, UseDeveloperExceptionPage]
  hsts                 adds Strict-Transport-Security [UseHsts]
  https-redirection    redirects HTTP to HTTPS [UseHttpsRedirection]
  static-files         serves files and short-circuits [UseStaticFiles]
  cookie-policy        cookie consent and policy [UseCookiePolicy]
  routing              selects the endpoint (and its metadata) for the request [UseRouting]
  rate-limiting        rejects excess requests [UseRateLimiter]
  request-localization sets the request culture [UseRequestLocalization]
  cors                 cross-origin headers and preflight [UseCors]
  authentication       establishes who the caller is [UseAuthentication]
  authorization        decides whether the caller may proceed [UseAuthorization]
  antiforgery          validates antiforgery tokens [UseAntiforgery]
  session              loads session state [UseSession]
  response-compression compresses responses [UseResponseCompression]
  response-caching     HTTP response cache [UseResponseCaching]
  output-caching       server output cache [UseOutputCache]
  request-timeouts     per-request timeouts [UseRequestTimeouts]
  endpoint             runs the handler; terminal for requests it matches [MapControllers, MapGet, ...]
  custom               anything else (no ordering rule except exception handling)

Rules, each taken from Microsoft's "ASP.NET Core Middleware" page (the reference order):
  FAIL exception-first            every stage before the first exception-handling stage: exception
                                  handler middleware "catches exceptions thrown in the following
                                  middlewares", so exceptions from earlier stages are not handled.
  FAIL cors-before-authentication cors after authentication or authorization ("UseCors should be
       cors-before-authorization  called before UseAuthentication and UseAuthorization").
  FAIL cors-before-response-caching  cors must come before response caching "to add CORS headers on
                                  every request, including cached responses".
  FAIL authentication-before-authorization  ("must appear in the order shown").
  FAIL routing-before-authorization  authorization evaluates the selected endpoint's requirements;
                                  the reference order puts routing before authentication and authorization.
  FAIL routing-before-rate-limiting  rate limiting with scope: endpoint "must be called after routing";
                                  scope: global may run before routing.
  FAIL <x>-before-output-caching  routing, cors, authentication and authorization "must come before"
                                  output caching.
  FAIL <x>-before-antiforgery     antiforgery "must be placed after" authentication and authorization.
  FAIL <x>-before-request-timeouts  request timeouts "must come after" exception handling and routing.
  FAIL cookie-policy-before-session, session-before-endpoint  session goes "after cookie policy
                                  middleware and before Razor Pages/MVC middleware".
  FAIL request-localization-before-static-files  localization "must appear before any middleware that
                                  might check the request culture, for example, static file middleware".
  WARN static-files-before-authentication / -authorization  static files "short-circuit further
                                  request processing", so files served there skip authentication and
                                  authorization (fine for public assets).
  WARN static-files-before-https-redirection  files served before the redirect are served over HTTP.
  WARN compression-after-static-files / -endpoint  compression placed after the stages whose responses
                                  it compresses ("before middleware that require compression"); the
                                  page notes caching and compression order can depend on the app.
  WARN after-endpoint             stages listed after the endpoint only run for requests no endpoint handled.
  WARN duplicate-role             a role other than custom appears twice.
  WARN no-exception-handling      no exception-handling stage at all.
  WARN authorization-without-authentication  authorization present, authentication not listed
                                  (fine if the framework adds it, as ASP.NET Core Identity does).
  Ordering rules apply only when both roles are present.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "pipeline-order"
ROLES = {
    "exception-handling": "turns exceptions into error responses",
    "hsts": "adds Strict-Transport-Security",
    "https-redirection": "redirects HTTP to HTTPS",
    "static-files": "serves files and short-circuits",
    "cookie-policy": "cookie consent and policy",
    "routing": "selects the endpoint and its metadata",
    "rate-limiting": "rejects excess requests (needs scope: endpoint | global)",
    "request-localization": "sets the request culture",
    "cors": "cross-origin headers and preflight",
    "authentication": "establishes who the caller is",
    "authorization": "decides whether the caller may proceed",
    "antiforgery": "validates antiforgery tokens",
    "session": "loads session state",
    "response-compression": "compresses responses",
    "response-caching": "HTTP response cache",
    "output-caching": "server output cache",
    "request-timeouts": "per-request timeouts",
    "endpoint": "runs the handler; terminal for matched requests",
    "custom": "anything else",
}
# (rule id, role that must come first, role that must come later, severity, reason).
# "rate-limiting@endpoint" means rate-limiting with scope: endpoint.
ORDER_RULES = [
    ("cors-before-authentication", "cors", "authentication", "FAIL", "UseCors should be called before UseAuthentication and UseAuthorization"),
    ("cors-before-authorization", "cors", "authorization", "FAIL", "UseCors should be called before UseAuthentication and UseAuthorization"),
    ("cors-before-response-caching", "cors", "response-caching", "FAIL", "CORS must come before response caching to add CORS headers to cached responses too"),
    ("authentication-before-authorization", "authentication", "authorization", "FAIL", "authorization needs the identity that authentication establishes"),
    ("routing-before-authorization", "routing", "authorization", "FAIL", "authorization evaluates the requirements of the endpoint that routing selected"),
    ("routing-before-rate-limiting", "routing", "rate-limiting@endpoint", "FAIL", "endpoint-specific rate limiting must run after routing"),
    ("routing-before-output-caching", "routing", "output-caching", "FAIL", "routing, CORS, authentication and authorization must come before output caching"),
    ("cors-before-output-caching", "cors", "output-caching", "FAIL", "routing, CORS, authentication and authorization must come before output caching"),
    ("authentication-before-output-caching", "authentication", "output-caching", "FAIL", "routing, CORS, authentication and authorization must come before output caching"),
    ("authorization-before-output-caching", "authorization", "output-caching", "FAIL", "routing, CORS, authentication and authorization must come before output caching"),
    ("authentication-before-antiforgery", "authentication", "antiforgery", "FAIL", "antiforgery must be placed after authentication and authorization"),
    ("authorization-before-antiforgery", "authorization", "antiforgery", "FAIL", "antiforgery must be placed after authentication and authorization"),
    ("exception-handling-before-request-timeouts", "exception-handling", "request-timeouts", "FAIL", "request timeouts must come after exception handling and routing"),
    ("routing-before-request-timeouts", "routing", "request-timeouts", "FAIL", "request timeouts must come after exception handling and routing"),
    ("cookie-policy-before-session", "cookie-policy", "session", "FAIL", "session goes after cookie policy and before the endpoint"),
    ("session-before-endpoint", "session", "endpoint", "FAIL", "session goes after cookie policy and before the endpoint"),
    ("request-localization-before-static-files", "request-localization", "static-files", "FAIL", "localization must come before any stage that checks the request culture, such as static files"),
    ("static-files-before-authentication", "authentication", "static-files", "WARN", "static files short-circuit, so files served there skip authentication; fine only for public assets"),
    ("static-files-before-authorization", "authorization", "static-files", "WARN", "static files short-circuit, so files served there skip authorization; fine only for public assets"),
    ("static-files-before-https-redirection", "https-redirection", "static-files", "WARN", "files served before the HTTPS redirect are served over plain HTTP"),
    ("compression-after-static-files", "response-compression", "static-files", "WARN", "compression must come before the stages whose responses it compresses"),
    ("compression-after-endpoint", "response-compression", "endpoint", "WARN", "compression must come before the stages whose responses it compresses"),
]


class InputProblem(Exception):
    pass


def load(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    else:
        try:
            import yaml  # PyYAML, only needed for YAML input
        except ImportError as exc:
            raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
        try:
            data = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            raise InputProblem(f"{path} is not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem("the file must contain a mapping with a 'pipeline' list")
    return data


def parse(data: dict) -> tuple[str, list[dict]]:
    name = str(data.get("name") or "pipeline")
    raw = data.get("pipeline")
    if not isinstance(raw, list) or not raw:
        raise InputProblem("'pipeline' must be a non-empty list")
    stages = []
    for index, item in enumerate(raw, 1):
        label = f"pipeline[{index}]"
        if not isinstance(item, dict):
            raise InputProblem(f"{label} must be a mapping with name and role")
        stage_name, role = item.get("name"), item.get("role")
        if not isinstance(stage_name, str) or not stage_name.strip():
            raise InputProblem(f"{label}.name must be a non-empty string")
        if role not in ROLES:
            raise InputProblem(f"{label}.role {role!r} is not a known role; use one of: {', '.join(sorted(ROLES))}")
        scope = item.get("scope")
        if role == "rate-limiting":
            if scope not in ("endpoint", "global"):
                raise InputProblem(f"{label}: rate-limiting needs scope: endpoint or scope: global")
        elif scope is not None:
            raise InputProblem(f"{label}.scope is only used with role rate-limiting")
        stages.append({"position": index, "name": stage_name, "role": role, "scope": scope})
    return name, stages


def keys(stage: dict) -> set[str]:
    k = {stage["role"]}
    if stage["role"] == "rate-limiting":
        k.add(f"rate-limiting@{stage['scope']}")
    return k


def analyse(name: str, stages: list[dict]) -> dict:
    findings = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "stages": where, "message": message})

    def label(stage: dict) -> str:
        return f"{stage['position']}.{stage['name']}"

    roles = [s["role"] for s in stages]
    handlers = [s for s in stages if s["role"] == "exception-handling"]
    if handlers:
        first = handlers[0]
        for stage in stages[: first["position"] - 1]:
            add("FAIL", "exception-first", label(stage),
                f"{stage['name']} ({stage['role']}) runs before {first['name']}; exceptions it throws are not handled")
    else:
        add("WARN", "no-exception-handling", "-", "no exception-handling stage; unhandled exceptions reach the server's default response")

    for rule, before, after, severity, reason in ORDER_RULES:
        for a in stages:
            if after not in keys(a):
                continue
            for b in stages:
                if before in keys(b) and b["position"] > a["position"]:
                    if severity == "FAIL":
                        message = f"{b['name']} ({b['role']}) must come before {a['name']} ({a['role']}): {reason}"
                    else:
                        message = f"{a['name']} ({a['role']}) runs before {b['name']} ({b['role']}): {reason}"
                    add(severity, rule, f"{label(a)}, {label(b)}", message)

    endpoints = [s for s in stages if s["role"] == "endpoint"]
    if endpoints:
        for stage in stages[endpoints[0]["position"]:]:
            if stage["role"] != "endpoint":
                add("WARN", "after-endpoint", label(stage),
                    f"{stage['name']} is listed after {endpoints[0]['name']}; it runs only for requests no endpoint handled")

    for role in sorted(set(roles)):
        if role != "custom" and roles.count(role) > 1:
            names = ", ".join(s["name"] for s in stages if s["role"] == role)
            add("WARN", "duplicate-role", role, f"role {role} appears {roles.count(role)} times ({names})")
    if "authorization" in roles and "authentication" not in roles:
        add("WARN", "authorization-without-authentication", "-",
            "authorization is listed without authentication; fine only if the framework adds authentication itself")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["stages"], f["message"]))
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "name": name,
        "pipeline": stages,
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {report['name']}: {len(report['pipeline'])} stages, {fails} fail, {warns} warn"]
    for s in report["pipeline"]:
        scope = f" ({s['scope']})" if s["scope"] else ""
        lines.append(f"  {s['position']:>2}. {s['name']:<28} {s['role']}{scope}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['stages']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pipeline", type=Path, nargs="?", help="YAML or JSON pipeline file")
    parser.add_argument("--roles", action="store_true", help="list the known roles and exit")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    if args.roles:
        report = {"schema_version": 1, "tool": TOOL, "ok": True, "roles": ROLES}
        print(json.dumps(report, indent=2, sort_keys=True) if args.json else
              "RESULT: known roles\n" + "\n".join(f"  {r:<22} {d}" for r, d in sorted(ROLES.items())))
        return 0
    try:
        if args.pipeline is None:
            raise InputProblem("give a pipeline file, or --roles")
        report = analyse(*parse(load(args.pipeline)))
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
