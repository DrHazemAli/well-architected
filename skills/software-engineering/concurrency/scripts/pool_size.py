#!/usr/bin/env python3
"""Size connection and worker pools with Little's law, and check them against a downstream limit.

Usage:
    # one pool, from flags
    python3 scripts/pool_size.py --rate 400 --hold-ms 25 [--headroom 0.25] [--instances 4]
                                 [--surge 1] [--pool 4] [--downstream-limit 100] [--reserved 10] [--json]
    # several pools that share one downstream (a database, a partner API), from a file
    python3 scripts/pool_size.py POOLS.yaml [--json]

Input file (YAML or JSON):

    downstream:
      name: orders-db
      max_connections: 200     # what the downstream accepts in total (e.g. PostgreSQL max_connections)
      reserved: 20             # kept free for admins, migrations, monitoring, replication
    pools:
      - service: orders-api
        rate_per_s: 600        # peak arrivals per second that need a connection, whole fleet
        hold_ms: 20            # mean time one request holds a connection, at peak
        instances: 6           # instances that share the load
        surge: 2               # extra instances alive during a rolling deploy or autoscale overshoot
        pool: 4                # configured pool size per instance (optional)
        headroom: 0.25         # optional, default 0.25

Formula (Little's law, L = lambda x W): the mean number of connections in use equals the arrival
rate times the mean time each request holds one. It holds for any arrival or service distribution
in a stable system, so it gives the mean, not the peak inside a second.

    in_use      = rate_per_s x hold_ms / 1000
    needed      = in_use x (1 + headroom)                       # headroom covers bursts and variance
    per_instance= ceil(needed / instances)                      # load spreads over instances
    fleet_max   = pool_or_per_instance x (instances + surge)    # connections opened at worst
    budget      = max_connections - reserved

Rules:
  FAIL undersized       a configured pool is smaller than per_instance: requests queue for a connection.
  FAIL downstream-limit the sum of fleet_max over all pools exceeds budget: the downstream refuses
                        connections (or every pool is starved) during a deploy or scale-out.
  WARN surge            surge not declared; rolling deploys briefly run extra instances.
  WARN oversized        a configured pool is more than 4x per_instance: idle connections hold
                        downstream memory and hide the real limit (4x is this tool's heuristic).

Without --pool/--downstream-limit (flags) or pool/downstream (file) there is nothing to gate: the
first line is RESULT: and the exit code is 0.

Defaults: headroom 0.25 is a starting policy, not a standard; set it from the burstiness you measure.
Exit codes: 0 pass (or RESULT), 1 a FAIL rule fired, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

TOOL = "pool-size"
DEFAULT_HEADROOM = 0.25
OVERSIZE_FACTOR = 4
EPS = 1e-9


class InputProblem(Exception):
    pass


def number(value, label: str, *, minimum: float = 0.0, strict: bool = False, integer: bool = False):
    if value is None:
        raise InputProblem(f"{label} is required")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputProblem(f"{label} must be a number, got {value!r}")
    if integer and not float(value).is_integer():
        raise InputProblem(f"{label} must be a whole number, got {value!r}")
    if (strict and value <= minimum) or (not strict and value < minimum):
        raise InputProblem(f"{label} must be {'>' if strict else '>='} {minimum}, got {value!r}")
    return int(value) if integer else float(value)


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
        raise InputProblem("the file must contain a mapping with a 'pools' list")
    return data


def parse_pool(raw: dict, label: str) -> dict:
    if not isinstance(raw, dict):
        raise InputProblem(f"{label} must be a mapping")
    service = raw.get("service", label)
    if not isinstance(service, str) or not service.strip():
        raise InputProblem(f"{label}.service must be a non-empty string")
    pool = raw.get("pool")
    return {
        "service": service,
        "rate_per_s": number(raw.get("rate_per_s"), f"{label}.rate_per_s", strict=True),
        "hold_ms": number(raw.get("hold_ms"), f"{label}.hold_ms", strict=True),
        "instances": number(raw.get("instances", 1), f"{label}.instances", minimum=1, integer=True),
        "surge": None if raw.get("surge") is None else number(raw["surge"], f"{label}.surge", integer=True),
        "pool": None if pool is None else number(pool, f"{label}.pool", minimum=1, integer=True),
        "headroom": number(raw.get("headroom", DEFAULT_HEADROOM), f"{label}.headroom"),
    }


def parse_downstream(raw) -> dict | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise InputProblem("downstream must be a mapping")
    limit = number(raw.get("max_connections"), "downstream.max_connections", minimum=1, integer=True)
    reserved = number(raw.get("reserved", 0), "downstream.reserved", integer=True)
    if reserved >= limit:
        raise InputProblem("downstream.reserved must be smaller than downstream.max_connections")
    return {"name": str(raw.get("name") or "downstream"), "max_connections": limit, "reserved": reserved}


def analyse(pools: list[dict], downstream: dict | None) -> dict:
    findings = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    fleet_total = 0
    for p in pools:
        in_use = p["rate_per_s"] * p["hold_ms"] / 1000.0
        needed = in_use * (1 + p["headroom"])
        per_instance = max(1, math.ceil(needed / p["instances"] - EPS))
        size = p["pool"] if p["pool"] is not None else per_instance
        surge = p["surge"] or 0
        fleet_max = size * (p["instances"] + surge)
        fleet_total += fleet_max
        p.update({
            "in_use": round(in_use, 3),
            "needed": round(needed, 3),
            "per_instance": per_instance,
            "fleet_max": fleet_max,
            "utilisation_at_peak": round(in_use / (size * p["instances"]), 3),
        })
        if p["pool"] is not None and p["pool"] < per_instance:
            add("FAIL", "undersized", p["service"],
                f"pool {p['pool']} per instance < {per_instance} needed "
                f"({p['rate_per_s']:g}/s x {p['hold_ms']:g} ms = {in_use:.2f} in use, +{p['headroom']:.0%} headroom, "
                f"over {p['instances']} instances); requests will queue for a connection")
        if p["pool"] is not None and p["pool"] > OVERSIZE_FACTOR * per_instance:
            add("WARN", "oversized", p["service"],
                f"pool {p['pool']} is more than {OVERSIZE_FACTOR}x the {per_instance} needed; idle connections "
                "cost the downstream memory and hide its real limit")
        if p["surge"] is None:
            add("WARN", "surge", p["service"],
                "surge not declared; rolling deploys and autoscaling briefly run extra instances that open their own pools")

    budget = None
    if downstream is not None:
        budget = downstream["max_connections"] - downstream["reserved"]
        if fleet_total > budget:
            parts = " + ".join(f"{p['service']} {p['fleet_max']}" for p in pools)
            add("FAIL", "downstream-limit", downstream["name"],
                f"pools can open {fleet_total} connections ({parts}) but {downstream['name']} allows {budget} "
                f"({downstream['max_connections']} max - {downstream['reserved']} reserved)")

    gated = downstream is not None or any(p["pool"] is not None for p in pools)
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["where"]))
    ok = not any(f["severity"] == "FAIL" for f in findings)
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": ok,
        "gated": gated,
        "downstream": downstream,
        "connection_budget": budget,
        "fleet_max_total": fleet_total,
        "pools": pools,
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    if not report["gated"]:
        verdict = "RESULT"
    else:
        verdict = "PASS" if report["ok"] else "FAIL"
    names = ", ".join(p["service"] for p in report["pools"])
    lines = [f"{verdict}: {names}: {fails} fail, {warns} warn"]
    if report["downstream"]:
        d = report["downstream"]
        lines.append(f"{d['name']}: fleet can open {report['fleet_max_total']} of {report['connection_budget']} "
                     f"allowed connections ({d['max_connections']} max - {d['reserved']} reserved)")
    lines.append("service            rate/s  hold_ms  in_use  +headroom  instances  per_instance  pool  fleet_max")
    for p in report["pools"]:
        pool = "-" if p["pool"] is None else str(p["pool"])
        lines.append(f"{p['service']:<18} {p['rate_per_s']:>6g}  {p['hold_ms']:>7g}  {p['in_use']:>6.2f}  "
                     f"{p['needed']:>9.2f}  {p['instances']:>9}  {p['per_instance']:>12}  {pool:>4}  {p['fleet_max']:>9}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}")
    return "\n".join(lines)


def from_args(args) -> tuple[list[dict], dict | None]:
    if args.rate is None or args.hold_ms is None:
        raise InputProblem("give a POOLS file, or --rate and --hold-ms")
    raw = {"service": args.service, "rate_per_s": args.rate, "hold_ms": args.hold_ms,
           "instances": args.instances, "headroom": args.headroom}
    if args.surge is not None:
        raw["surge"] = args.surge
    if args.pool is not None:
        raw["pool"] = args.pool
    downstream = None
    if args.downstream_limit is not None:
        downstream = parse_downstream({"name": "downstream", "max_connections": args.downstream_limit,
                                       "reserved": args.reserved})
    elif args.reserved:
        raise InputProblem("--reserved needs --downstream-limit")
    return [parse_pool(raw, "pool")], downstream


def from_file(path: Path) -> tuple[list[dict], dict | None]:
    data = load(path)
    raw_pools = data.get("pools")
    if not isinstance(raw_pools, list) or not raw_pools:
        raise InputProblem("'pools' must be a non-empty list")
    pools = [parse_pool(raw, f"pools[{i}]") for i, raw in enumerate(raw_pools, 1)]
    services = [p["service"] for p in pools]
    if len(set(services)) != len(services):
        raise InputProblem("each pool needs a unique service name")
    return pools, parse_downstream(data.get("downstream"))


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pools_file", nargs="?", type=Path, help="YAML or JSON file with several pools")
    parser.add_argument("--service", default="pool", help="name shown in the report (flag mode)")
    parser.add_argument("--rate", type=float, help="peak arrivals per second that need the pool, whole fleet")
    parser.add_argument("--hold-ms", type=float, help="mean milliseconds one request holds a connection or worker")
    parser.add_argument("--headroom", type=float, default=DEFAULT_HEADROOM, help="extra share for bursts (default 0.25)")
    parser.add_argument("--instances", type=int, default=1, help="instances sharing the load (default 1)")
    parser.add_argument("--surge", type=int, help="extra instances alive during deploys or scale-out")
    parser.add_argument("--pool", type=int, help="configured pool size per instance, to check")
    parser.add_argument("--downstream-limit", type=int, help="connections the downstream accepts in total")
    parser.add_argument("--reserved", type=int, default=0, help="downstream connections kept for others")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.pools_file is not None:
            if any(v is not None for v in (args.rate, args.hold_ms, args.pool, args.downstream_limit, args.surge)):
                raise InputProblem("give either a POOLS file or flags, not both")
            pools, downstream = from_file(args.pools_file)
        else:
            pools, downstream = from_args(args)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    report = analyse(pools, downstream)
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
