#!/usr/bin/env python3
"""Check route-level SSR rendering, streaming, hydration, caching, performance and security.

Usage:
    python3 scripts/ssr_contract.py SSR.yaml [--strict] [--json]

Input is a YAML or JSON manifest with app, optional budgets and routes. Each route declares
rendering, framework, shell, suspense boundaries, hydration risks/mitigations, cache scope,
security flags/server actions/CSP, performance metrics and buffering. See
assets/examples/ssr-valid.yaml.

Rules (FAIL unless marked WARN; --strict promotes WARN to FAIL):
  * streaming-ssr/ppr need suspense and status checks before streaming; no redirect/notFound
    after streaming starts.
  * Suspense fallback missing/empty without null_intentional fails; LCP inside is WARN.
  * Hydration nondeterminism needs a mitigation; mismatched identifier prefix fails.
  * Public/shared cache with per-user/auth or Set-Cookie fails; no-store with freshness fails;
    private with s-maxage fails; localized needs Accept-Language Vary; tenant needs tenant/cookie
    Vary; stale-while-revalidate needs a freshness lifetime.
  * Server-only/raw/unfiltered props expose data; each server action needs authn, authz and input
    validation; strict CSP cannot use unsafe-inline/unsafe-eval; per-request nonce needs dynamic
    rendering (PPR nonce is WARN); missing CSP is WARN.
  * PPR needs cache_components; declared route metrics must fit app budgets; streaming with
    buffering enabled is WARN.

Exit 0 pass, 1 findings (or warnings with --strict), 2 invalid input. Deterministic: standard
library plus PyYAML; no browser, network, clock, Hydration runtime or code execution.
"""
from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "ssr-contract"
RENDERINGS = {"csr", "ssr", "streaming-ssr", "ssg", "ppr"}
FRAMEWORKS = {"next-app", "next-pages", "react-router", "remix", "generic"}
MITIGATIONS = {"none", "server_snapshot", "use_effect", "use_browser", "suppress_warning", "identifier_prefix"}
CACHE_SCOPES = {"public", "private", "no-store"}
CSP_MODES = {"strict", "report-only", "none"}
STREAMING = {"streaming-ssr", "ppr"}
METRICS = {"lcp_ms", "inp_ms", "cls", "html_bytes", "js_bytes"}
TENANT_VARY = {"cookie", "x-tenant", "tenant"}


class InputProblem(Exception):
    pass


def mapping(value: Any, where: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise InputProblem(f"{where} must be a mapping")
    return value


def allowed(value: dict[str, Any], keys: set[str], where: str) -> None:
    extra = set(value) - keys
    if extra:
        raise InputProblem(f"{where}: unknown keys {sorted(extra)}")


def string(value: Any, where: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InputProblem(f"{where} must be a non-empty string")
    return value


def boolean(value: Any, where: str) -> bool:
    if not isinstance(value, bool):
        raise InputProblem(f"{where} must be true or false")
    return value


def number(value: Any, where: str, *, allow_negative: bool = False) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputProblem(f"{where} must be a number")
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise InputProblem(f"{where} must be a finite number") from exc
    if not result.is_finite() or (not allow_negative and result < 0):
        raise InputProblem(f"{where} must be a {'finite' if allow_negative else 'non-negative finite'} number")
    return result


def string_list(value: Any, where: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) and item.strip() for item in value):
        raise InputProblem(f"{where} must be a list of non-empty strings")
    return list(value)


def parse_budgets(raw: Any) -> dict[str, Decimal]:
    if raw is None:
        return {}
    budgets = mapping(raw, "budgets")
    allowed(budgets, METRICS, "budgets")
    return {key: number(budgets[key], f"budgets.{key}", allow_negative=(key == "cls")) for key in budgets}


def parse_route(raw: Any, index: int) -> dict[str, Any]:
    route = mapping(raw, f"routes[{index}]")
    allowed(route, {"path", "rendering", "framework", "cache_components", "shell", "suspense",
                    "hydration", "cache", "security", "performance", "buffering"}, f"routes[{index}]")
    path = string(route.get("path"), f"routes[{index}].path")
    where = f"routes[{path}]"
    rendering = string(route.get("rendering"), f"{where}.rendering")
    if rendering not in RENDERINGS:
        raise InputProblem(f"{where}.rendering must be one of {sorted(RENDERINGS)}")
    framework = string(route.get("framework"), f"{where}.framework")
    if framework not in FRAMEWORKS:
        raise InputProblem(f"{where}.framework must be one of {sorted(FRAMEWORKS)}")
    cache_components = boolean(route.get("cache_components", False), f"{where}.cache_components")

    shell_raw = mapping(route.get("shell"), f"{where}.shell")
    allowed(shell_raw, {"status_checks_before_stream", "redirect_after_stream", "not_found_after_stream"},
            f"{where}.shell")
    shell = {
        key: boolean(shell_raw.get(key), f"{where}.shell.{key}")
        for key in ("status_checks_before_stream", "redirect_after_stream", "not_found_after_stream")
    }

    suspense_raw = route.get("suspense", [])
    if not isinstance(suspense_raw, list):
        raise InputProblem(f"{where}.suspense must be a list")
    suspense = []
    seen_ids: set[str] = set()
    for boundary_index, item in enumerate(suspense_raw):
        bwhere = f"{where}.suspense[{boundary_index}]"
        boundary = mapping(item, bwhere)
        allowed(boundary, {"id", "fallback", "null_intentional", "lcp_inside"}, bwhere)
        bid = string(boundary.get("id"), f"{bwhere}.id")
        if bid in seen_ids:
            raise InputProblem(f"{bwhere}.id duplicates {bid}")
        seen_ids.add(bid)
        fallback = boundary.get("fallback")
        if fallback is not None and not isinstance(fallback, str):
            raise InputProblem(f"{bwhere}.fallback must be a string or null")
        suspense.append({
            "id": bid,
            "fallback": fallback,
            "null_intentional": boolean(boundary.get("null_intentional", False), f"{bwhere}.null_intentional"),
            "lcp_inside": boolean(boundary.get("lcp_inside", False), f"{bwhere}.lcp_inside"),
        })

    hydration_raw = mapping(route.get("hydration"), f"{where}.hydration")
    allowed(hydration_raw, {"nondeterministic", "mitigation", "identifier_prefix",
                            "identifier_prefix_matches_server"}, f"{where}.hydration")
    mitigation = string(hydration_raw.get("mitigation"), f"{where}.hydration.mitigation")
    if mitigation not in MITIGATIONS:
        raise InputProblem(f"{where}.hydration.mitigation must be one of {sorted(MITIGATIONS)}")
    hydration = {
        "nondeterministic": string_list(hydration_raw.get("nondeterministic"), f"{where}.hydration.nondeterministic"),
        "mitigation": mitigation,
        "identifier_prefix": boolean(hydration_raw.get("identifier_prefix", False), f"{where}.hydration.identifier_prefix"),
        "identifier_prefix_matches_server": boolean(
            hydration_raw.get("identifier_prefix_matches_server", True),
            f"{where}.hydration.identifier_prefix_matches_server",
        ),
    }

    cache_raw = mapping(route.get("cache"), f"{where}.cache")
    allowed(cache_raw, {"scope", "max_age_s", "s_maxage_s", "stale_while_revalidate_s", "sets_cookie",
                        "vary", "localized", "tenant_vary", "per_user", "auth"}, f"{where}.cache")
    scope = string(cache_raw.get("scope"), f"{where}.cache.scope")
    if scope not in CACHE_SCOPES:
        raise InputProblem(f"{where}.cache.scope must be one of {sorted(CACHE_SCOPES)}")
    cache = {
        "scope": scope,
        "max_age_s": number(cache_raw.get("max_age_s"), f"{where}.cache.max_age_s"),
        "s_maxage_s": number(cache_raw.get("s_maxage_s"), f"{where}.cache.s_maxage_s"),
        "stale_while_revalidate_s": number(cache_raw.get("stale_while_revalidate_s"), f"{where}.cache.stale_while_revalidate_s"),
        "sets_cookie": boolean(cache_raw.get("sets_cookie"), f"{where}.cache.sets_cookie"),
        "vary": string_list(cache_raw.get("vary"), f"{where}.cache.vary"),
        "localized": boolean(cache_raw.get("localized"), f"{where}.cache.localized"),
        "tenant_vary": boolean(cache_raw.get("tenant_vary"), f"{where}.cache.tenant_vary"),
        "per_user": boolean(cache_raw.get("per_user", False), f"{where}.cache.per_user"),
        "auth": boolean(cache_raw.get("auth", False), f"{where}.cache.auth"),
    }

    security_raw = mapping(route.get("security"), f"{where}.security")
    allowed(security_raw, {"secrets_in_client_props", "raw_records_to_client",
                           "unfiltered_client_props", "server_actions", "csp"}, f"{where}.security")
    security = {
        "secrets_in_client_props": boolean(security_raw.get("secrets_in_client_props", False), f"{where}.security.secrets_in_client_props"),
        "raw_records_to_client": boolean(security_raw.get("raw_records_to_client", False), f"{where}.security.raw_records_to_client"),
        "unfiltered_client_props": boolean(security_raw.get("unfiltered_client_props", False), f"{where}.security.unfiltered_client_props"),
        "server_actions": [],
        "csp": None,
    }
    actions_raw = security_raw.get("server_actions", [])
    if not isinstance(actions_raw, list):
        raise InputProblem(f"{where}.security.server_actions must be a list")
    for action_index, item in enumerate(actions_raw):
        awhere = f"{where}.security.server_actions[{action_index}]"
        action = mapping(item, awhere)
        allowed(action, {"name", "authn", "authz", "input_validation"}, awhere)
        security["server_actions"].append({
            "name": string(action.get("name"), f"{awhere}.name"),
            "authn": boolean(action.get("authn", False), f"{awhere}.authn"),
            "authz": boolean(action.get("authz", False), f"{awhere}.authz"),
            "input_validation": boolean(action.get("input_validation", False), f"{awhere}.input_validation"),
        })
    if "csp" in security_raw:
        csp_raw = mapping(security_raw["csp"], f"{where}.security.csp")
        allowed(csp_raw, {"present", "mode", "script_src", "dynamic_rendering", "nonce_per_request"}, f"{where}.security.csp")
        mode = string(csp_raw.get("mode"), f"{where}.security.csp.mode")
        if mode not in CSP_MODES:
            raise InputProblem(f"{where}.security.csp.mode must be one of {sorted(CSP_MODES)}")
        security["csp"] = {
            "present": boolean(csp_raw.get("present"), f"{where}.security.csp.present"),
            "mode": mode,
            "script_src": string_list(csp_raw.get("script_src"), f"{where}.security.csp.script_src"),
            "dynamic_rendering": boolean(csp_raw.get("dynamic_rendering"), f"{where}.security.csp.dynamic_rendering"),
            "nonce_per_request": boolean(csp_raw.get("nonce_per_request"), f"{where}.security.csp.nonce_per_request"),
        }

    performance_raw = route.get("performance", {})
    performance_mapping = mapping(performance_raw, f"{where}.performance")
    allowed(performance_mapping, METRICS, f"{where}.performance")
    performance = {
        key: number(performance_mapping[key], f"{where}.performance.{key}", allow_negative=(key == "cls"))
        for key in performance_mapping
    }
    buffering_raw = route.get("buffering", {})
    buffering_mapping = mapping(buffering_raw, f"{where}.buffering") if buffering_raw else {}
    allowed(buffering_mapping, {"proxy_buffering_disabled", "compression_flush"}, f"{where}.buffering")
    buffering = {
        "proxy_buffering_disabled": boolean(buffering_mapping.get("proxy_buffering_disabled", True), f"{where}.buffering.proxy_buffering_disabled"),
        "compression_flush": boolean(buffering_mapping.get("compression_flush", True), f"{where}.buffering.compression_flush"),
    }
    return {
        "path": path, "rendering": rendering, "framework": framework,
        "cache_components": cache_components, "shell": shell, "suspense": suspense,
        "hydration": hydration, "cache": cache, "security": security,
        "performance": performance, "buffering": buffering,
    }


def parse(raw: Any) -> dict[str, Any]:
    root = mapping(raw, "manifest")
    allowed(root, {"schema_version", "app", "budgets", "routes"}, "manifest")
    if root.get("schema_version") != 1:
        raise InputProblem("schema_version must be 1")
    app = string(root.get("app"), "app")
    budgets = parse_budgets(root.get("budgets"))
    routes_raw = root.get("routes")
    if not isinstance(routes_raw, list) or not routes_raw:
        raise InputProblem("routes must be a non-empty list")
    routes = []
    seen: set[str] = set()
    for index, item in enumerate(routes_raw):
        route = parse_route(item, index)
        if route["path"] in seen:
            raise InputProblem(f"routes[{index}].path duplicates {route['path']}")
        seen.add(route["path"])
        routes.append(route)
    return {"app": app, "budgets": budgets, "routes": routes}


def evaluate(manifest: dict[str, Any]) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    findings: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    budgets = manifest["budgets"]

    def fail(rule: str, locator: str, message: str) -> None:
        findings.append({"rule": rule, "locator": locator, "severity": "FAIL", "message": message})

    def warn(rule: str, locator: str, message: str) -> None:
        warnings.append({"rule": rule, "locator": locator, "severity": "WARN", "message": message})

    for route in manifest["routes"]:
        path = route["path"]
        base = f"routes[{path}]"
        rendering = route["rendering"]
        shell = route["shell"]
        hydration = route["hydration"]
        cache = route["cache"]
        security = route["security"]
        csp = security["csp"]

        if rendering in STREAMING:
            if not route["suspense"]:
                fail("missing-suspense", f"{base}.suspense", "streaming/PPR route needs at least one Suspense boundary")
            if (not shell["status_checks_before_stream"] or shell["redirect_after_stream"]
                    or shell["not_found_after_stream"]):
                fail("status-after-stream", f"{base}.shell",
                    "streaming status must be decided before streaming; no redirect/notFound after bytes flush")
        for boundary in route["suspense"]:
            fallback = boundary["fallback"]
            if (fallback is None or fallback.strip() == "") and not boundary["null_intentional"]:
                fail("missing-fallback", f"{base}.suspense[{boundary['id']}].fallback",
                    "Suspense fallback is empty/null without null_intentional: true")
            if boundary["lcp_inside"]:
                warn("lcp-in-suspense", f"{base}.suspense[{boundary['id']}].lcp_inside",
                    "LCP candidate inside a Suspense boundary may delay LCP or shift layout")

        if hydration["nondeterministic"] and hydration["mitigation"] == "none":
            fail("hydration-mismatch", f"{base}.hydration",
                "nondeterministic hydration sources without mitigation: "
                + ", ".join(hydration["nondeterministic"]))
        if (hydration["identifier_prefix"] or hydration["mitigation"] == "identifier_prefix") \
                and not hydration["identifier_prefix_matches_server"]:
            fail("hydration-id-prefix", f"{base}.hydration.identifier_prefix",
                "identifierPrefix must match between server and client roots")

        if cache["scope"] == "public" and (cache["per_user"] or cache["auth"]):
            fail("private-public-cache", f"{base}.cache.scope",
                "public/shared cache cannot serve per-user or authenticated content")
        if cache["scope"] == "no-store" and (cache["max_age_s"] > 0 or cache["s_maxage_s"] > 0):
            fail("private-public-cache", f"{base}.cache.scope",
                "no-store route declares positive cache freshness")
        if cache["scope"] == "private" and cache["s_maxage_s"] > 0:
            fail("private-public-cache", f"{base}.cache.scope",
                "private route declares shared-cache s-maxage")
        if cache["sets_cookie"] and cache["scope"] == "public":
            fail("set-cookie-public-cache", f"{base}.cache",
                "Set-Cookie on a public/shared cache route can leak or mix sessions")
        vary = {item.strip().lower() for item in cache["vary"]}
        if cache["localized"] and "accept-language" not in vary:
            fail("vary-missing-dimension", f"{base}.cache.vary",
                "localized route must include Accept-Language in Vary")
        if cache["tenant_vary"] and not (vary & TENANT_VARY):
            fail("vary-missing-dimension", f"{base}.cache.vary",
                "tenant-varying route must include Cookie/X-Tenant/tenant in Vary")
        if cache["stale_while_revalidate_s"] > 0 and cache["max_age_s"] <= 0 and cache["s_maxage_s"] <= 0:
            fail("swr-without-freshness", f"{base}.cache.stale_while_revalidate_s",
                "stale-while-revalidate needs a positive freshness lifetime")

        exposed = [name for name in ("secrets_in_client_props", "raw_records_to_client", "unfiltered_client_props")
                   if security[name]]
        if exposed:
            fail("secret-in-props", f"{base}.security",
                "client props expose server-only/raw/unfiltered data: " + ", ".join(exposed))
        for action in security["server_actions"]:
            missing = [name for name in ("authn", "authz", "input_validation") if not action[name]]
            if missing:
                fail("server-action-authz", f"{base}.security.server_actions[{action['name']}]",
                    "server action missing " + ", ".join(missing))
        if csp is None or not csp["present"]:
            warn("csp-missing", f"{base}.security.csp", "route does not declare an enforced Content Security Policy")
        else:
            scripts = {token.strip().lower() for token in csp["script_src"]}
            if csp["mode"] == "strict" and scripts & {"'unsafe-inline'", "unsafe-inline", "'unsafe-eval'", "unsafe-eval"}:
                fail("csp-unsafe-inline", f"{base}.security.csp.script_src",
                    "strict CSP script-src uses unsafe-inline/unsafe-eval")
            uses_nonce = csp["nonce_per_request"] or any("nonce-" in token for token in scripts)
            if csp["mode"] == "strict" and uses_nonce and not csp["dynamic_rendering"]:
                fail("csp-nonce-static", f"{base}.security.csp.dynamic_rendering",
                    "per-request CSP nonce requires dynamic rendering")
            if uses_nonce and (rendering == "ppr" or route["cache_components"]):
                warn("csp-nonce-ppr", f"{base}.security.csp",
                    "per-request nonce with PPR/Cache Components may conflict; verify framework support")

        if rendering == "ppr" and not route["cache_components"]:
            fail("ppr-without-cache-components", f"{base}.cache_components",
                "PPR route requires cache_components: true")
        for metric, value in route["performance"].items():
            if metric in budgets and value > budgets[metric]:
                fail("performance-budget", f"{base}.performance.{metric}",
                    f"{metric} {value} exceeds app budget {budgets[metric]}")
        if rendering in STREAMING and (not route["buffering"]["proxy_buffering_disabled"]
                                       or not route["buffering"]["compression_flush"]):
            warn("stream-buffered", f"{base}.buffering",
                "streaming route may be buffered by proxy or compression settings")
    return findings, warnings


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check route-level SSR contracts.")
    parser.add_argument("manifest", help="SSR contract YAML/JSON")
    parser.add_argument("--strict", action="store_true", help="Promote warnings to failures")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)
    try:
        manifest = parse(yaml.safe_load(Path(args.manifest).read_text(encoding="utf-8")))
    except OSError as exc:
        print(f"ERROR: cannot read {args.manifest}: {exc}", file=sys.stderr)
        return 2
    except yaml.YAMLError as exc:
        print(f"ERROR: invalid YAML: {exc}", file=sys.stderr)
        return 2
    except InputProblem as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    findings, warnings = evaluate(manifest)
    if args.strict:
        findings = [*findings, *[{**item, "severity": "FAIL"} for item in warnings]]
        warnings = []
    findings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    warnings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    ok = not findings
    if args.json:
        print(json.dumps({
            "schema_version": 1, "tool": TOOL, "ok": ok, "app": manifest["app"],
            "routes": len(manifest["routes"]), "strict": args.strict,
            "findings": findings, "warnings": warnings,
        }, indent=2, sort_keys=True))
    else:
        status = "PASS" if ok else "FAIL"
        print(f"{status}: {manifest['app']}, {len(manifest['routes'])} route(s), "
              f"{len(findings)} fail, {len(warnings)} warn")
        for finding in [*findings, *warnings]:
            print(f"[{finding['severity']}] {finding['rule']}: {finding['locator']}: {finding['message']}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
