#!/usr/bin/env python3
"""Check a bounded-uncertainty clock contract and its commit-wait arithmetic.

Usage:
    python3 scripts/clock_contract.py CLOCK.yaml [--json]

Input is a YAML or JSON manifest:

    schema_version: 1
    name: orders-clock
    sources:
      - type: ptp
        phc_error_bound_us: 0.5
    sync_policy:
      trusted_states: [synchronized]
      fail_closed: true
      max_sync_age_ms: 1000
      max_clock_error_us: 500
      drift_ppm: 15
      base_error_us: 100
      interval_width_us: 1000
      leap_handling: slew
      monotonic_required: true
    commit_wait:
      timestamp: latest
      max_wait_ms: 1
    hlc:
      enabled: true
      causal_only: true
      claims_external_consistency: false

Rules:
  * Trusted states may only be synchronized/free_running and fail_closed must be true.
  * Worst-case clock error is base_error_us + drift_ppm * max_sync_age_ms / 1000 and must fit
    max_clock_error_us. Chrony sources must include their own bound in base_error_us:
    abs(system_time_offset_us) + root_dispersion_us + root_delay_us / 2.
  * interval_width_us must cover 2 * max_clock_error_us (half-width epsilon).
  * Commit-wait uses the interval width: latest needs at least width ms, midpoint at least
    width / 2 ms. A fixed epsilon wait is insufficient for latest.
  * A PTP source needs an explicit hardware error bound (phc_error_bound_us) or
    hw_error_bound_accounted: true; PTP hardware bounds are not automatically in NTP dispersion.
  * leap_handling must not be none and monotonic_required must be true.
  * HLC is causality-only in this contract and cannot claim bounded external consistency alone.

Exit 0 pass, 1 findings, 2 invalid input. Deterministic: standard library plus PyYAML;
no clock, network, randomness or code execution.
"""
from __future__ import annotations

import argparse
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

from clock_common import (
    TRUSTED_STATES, InputProblem, allowed_keys, as_bool, as_mapping, as_number, as_string,
    fmt_num, load_manifest, print_report,
)

TOOL = "clock-contract"
SOURCE_TYPES = {
    "ntp", "chrony", "ptp", "aws-time-sync", "clockbound", "truetime-style", "hlc", "monotonic",
}
LEAP_HANDLING = {"none", "slew", "step", "smear", "reject", "tai"}
TOP_KEYS = {"schema_version", "name", "sources", "sync_policy", "commit_wait", "hlc"}
SYNC_KEYS = {
    "trusted_states", "fail_closed", "max_sync_age_ms", "max_clock_error_us", "drift_ppm",
    "base_error_us", "interval_width_us", "leap_handling", "monotonic_required",
    "hw_error_bound_accounted",
}
SOURCE_KEYS = {
    "type", "system_time_offset_us", "root_delay_us", "root_dispersion_us", "error_bound_us",
    "phc_error_bound_us", "hw_error_bound_us",
}
WAIT_KEYS = {"timestamp", "max_wait_ms", "overlap_replication"}
HLC_KEYS = {"enabled", "causal_only", "claims_external_consistency"}


def parse_manifest(raw: Any) -> dict[str, Any]:
    root = as_mapping(raw, "manifest")
    allowed_keys(root, TOP_KEYS, "manifest")
    if root.get("schema_version") != 1:
        raise InputProblem("schema_version must be 1")
    manifest: dict[str, Any] = {
        "name": as_string(root.get("name"), "name"),
        "sources": [],
    }
    raw_sources = root.get("sources")
    if not isinstance(raw_sources, list) or not raw_sources:
        raise InputProblem("sources must be a non-empty list")
    for index, item in enumerate(raw_sources):
        where = f"sources[{index}]"
        source = as_mapping(item, where)
        allowed_keys(source, SOURCE_KEYS, where)
        kind = as_string(source.get("type"), f"{where}.type")
        if kind not in SOURCE_TYPES:
            raise InputProblem(f"{where}.type must be one of {sorted(SOURCE_TYPES)}")
        parsed: dict[str, Any] = {"type": kind}
        for key in ("system_time_offset_us", "root_delay_us", "root_dispersion_us",
                    "error_bound_us", "phc_error_bound_us", "hw_error_bound_us"):
            if key in source:
                parsed[key] = as_number(
                    source[key], f"{where}.{key}",
                    allow_negative=(key == "system_time_offset_us"),
                )
        if kind == "chrony":
            for key in ("system_time_offset_us", "root_delay_us", "root_dispersion_us"):
                if key not in parsed:
                    raise InputProblem(f"{where}.{key} is required for a chrony source")
        manifest["sources"].append(parsed)

    raw_sync = as_mapping(root.get("sync_policy"), "sync_policy")
    allowed_keys(raw_sync, SYNC_KEYS, "sync_policy")
    trusted = raw_sync.get("trusted_states")
    if not isinstance(trusted, list) or not trusted or not all(isinstance(x, str) and x for x in trusted):
        raise InputProblem("sync_policy.trusted_states must be a non-empty list of strings")
    sync = {
        "trusted_states": list(trusted),
        "fail_closed": as_bool(raw_sync.get("fail_closed"), "sync_policy.fail_closed"),
        "max_sync_age_ms": as_number(raw_sync.get("max_sync_age_ms"), "sync_policy.max_sync_age_ms", positive=True),
        "max_clock_error_us": as_number(raw_sync.get("max_clock_error_us"), "sync_policy.max_clock_error_us", positive=True),
        "drift_ppm": as_number(raw_sync.get("drift_ppm"), "sync_policy.drift_ppm"),
        "base_error_us": as_number(raw_sync.get("base_error_us"), "sync_policy.base_error_us"),
        "interval_width_us": as_number(raw_sync.get("interval_width_us"), "sync_policy.interval_width_us", positive=True),
        "leap_handling": as_string(raw_sync.get("leap_handling"), "sync_policy.leap_handling"),
        "monotonic_required": as_bool(raw_sync.get("monotonic_required"), "sync_policy.monotonic_required"),
        "hw_error_bound_accounted": as_bool(
            raw_sync.get("hw_error_bound_accounted", False), "sync_policy.hw_error_bound_accounted",
        ),
    }
    if sync["leap_handling"] not in LEAP_HANDLING:
        raise InputProblem(f"sync_policy.leap_handling must be one of {sorted(LEAP_HANDLING)}")
    manifest["sync_policy"] = sync

    raw_wait = as_mapping(root.get("commit_wait"), "commit_wait")
    allowed_keys(raw_wait, WAIT_KEYS, "commit_wait")
    timestamp = as_string(raw_wait.get("timestamp"), "commit_wait.timestamp")
    if timestamp not in {"latest", "midpoint"}:
        raise InputProblem("commit_wait.timestamp must be latest or midpoint")
    commit_wait = {
        "timestamp": timestamp,
        "max_wait_ms": as_number(raw_wait.get("max_wait_ms"), "commit_wait.max_wait_ms"),
        "overlap_replication": as_bool(
            raw_wait.get("overlap_replication", False), "commit_wait.overlap_replication",
        ),
    }
    manifest["commit_wait"] = commit_wait

    raw_hlc = as_mapping(root.get("hlc", {}), "hlc")
    allowed_keys(raw_hlc, HLC_KEYS, "hlc")
    manifest["hlc"] = {
        "enabled": as_bool(raw_hlc.get("enabled", False), "hlc.enabled"),
        "causal_only": as_bool(raw_hlc.get("causal_only", True), "hlc.causal_only"),
        "claims_external_consistency": as_bool(
            raw_hlc.get("claims_external_consistency", False), "hlc.claims_external_consistency",
        ),
    }
    return manifest


def source_bound(source: dict[str, Any]) -> Decimal:
    if source["type"] == "chrony":
        return (
            abs(source["system_time_offset_us"])
            + source["root_dispersion_us"]
            + source["root_delay_us"] / Decimal(2)
        )
    for key in ("phc_error_bound_us", "hw_error_bound_us", "error_bound_us"):
        if key in source:
            return source[key]
    return Decimal(0)


def evaluate(manifest: dict[str, Any]) -> tuple[list[dict[str, str]], dict[str, str]]:
    findings: list[dict[str, str]] = []
    sync = manifest["sync_policy"]
    wait = manifest["commit_wait"]
    hlc = manifest["hlc"]

    def add(rule: str, locator: str, message: str) -> None:
        findings.append({"rule": rule, "locator": locator, "severity": "FAIL", "message": message})

    if not sync["fail_closed"]:
        add("trust-unbounded-state", "sync_policy.fail_closed",
            "fail_closed must be true; untrusted clock states must never be used")
    bad_states = [state for state in sync["trusted_states"] if state not in TRUSTED_STATES]
    if bad_states:
        add("trust-unbounded-state", "sync_policy.trusted_states",
            f"trusted_states includes unbounded state(s): {', '.join(bad_states)}")

    worst_error = sync["base_error_us"] + sync["drift_ppm"] * sync["max_sync_age_ms"] / Decimal(1000)
    if worst_error > sync["max_clock_error_us"]:
        add("clock-error-budget", "sync_policy.max_clock_error_us",
            f"worst error {fmt_num(worst_error)} us exceeds max_clock_error_us "
            f"{fmt_num(sync['max_clock_error_us'])} us")

    max_source = max((source_bound(item) for item in manifest["sources"]), default=Decimal(0))
    if max_source > sync["base_error_us"]:
        add("base-error-below-source-bound", "sync_policy.base_error_us",
            f"base_error_us {fmt_num(sync['base_error_us'])} us is below the declared source "
            f"bound {fmt_num(max_source)} us")

    ptp_sources = [item for item in manifest["sources"] if item["type"] == "ptp"]
    if ptp_sources:
        accounted = sync["hw_error_bound_accounted"] or any(
            item.get("phc_error_bound_us", Decimal(0)) > 0 or item.get("hw_error_bound_us", Decimal(0)) > 0
            for item in ptp_sources
        )
        if not accounted:
            add("ptp-bound-not-accounted", "sources",
                "PTP hardware error bound is not accounted for; declare phc_error_bound_us or "
                "hw_error_bound_accounted: true")

    if sync["interval_width_us"] < 2 * sync["max_clock_error_us"]:
        add("interval-width-budget", "sync_policy.interval_width_us",
            f"interval_width_us {fmt_num(sync['interval_width_us'])} is below "
            f"2 * max_clock_error_us ({fmt_num(2 * sync['max_clock_error_us'])})")

    if wait["timestamp"] == "latest":
        required_wait = sync["interval_width_us"] / Decimal(1000)
    else:
        required_wait = sync["interval_width_us"] / Decimal(2000)
    if wait["max_wait_ms"] < required_wait:
        add("commit-wait-insufficient", "commit_wait.max_wait_ms",
            f"max_wait_ms {fmt_num(wait['max_wait_ms'])} is below required "
            f"{fmt_num(required_wait)} ms for timestamp {wait['timestamp']}")

    if sync["leap_handling"] == "none" or not sync["monotonic_required"]:
        reasons = []
        if sync["leap_handling"] == "none":
            reasons.append("leap_handling is none")
        if not sync["monotonic_required"]:
            reasons.append("monotonic_required is false")
        add("leap-not-handled", "sync_policy.leap_handling", "; ".join(reasons))

    if hlc["claims_external_consistency"]:
        add("hlc-external-consistency", "hlc.claims_external_consistency",
            "HLC alone is causal; use a bounded clock plus commit-wait for external consistency")
    if hlc["enabled"] and not hlc["causal_only"]:
        add("hlc-scope", "hlc.causal_only",
            "HLC must be declared causal_only unless a separate bounded clock proves ordering")

    metrics = {
        "worst_error_us": fmt_num(worst_error),
        "required_commit_wait_ms": fmt_num(required_wait),
        "sources": str(len(manifest["sources"])),
    }
    return findings, metrics


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a bounded-uncertainty clock contract.")
    parser.add_argument("manifest", help="Clock YAML/JSON manifest")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)
    try:
        manifest = parse_manifest(load_manifest(Path(args.manifest)))
    except InputProblem as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    findings, metrics = evaluate(manifest)
    summary = (
        f"{manifest['name']}, {len(manifest['sources'])} source(s), {len(findings)} fail, 0 warn "
        f"(worst error {metrics['worst_error_us']} us, commit wait "
        f"{metrics['required_commit_wait_ms']} ms)"
    )
    return print_report(TOOL, summary, findings, [], {
        "name": manifest["name"],
        "sources": len(manifest["sources"]),
        "worst_error_us": metrics["worst_error_us"],
        "required_commit_wait_ms": metrics["required_commit_wait_ms"],
    }, args.json)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
