#!/usr/bin/env python3
"""Compute hit ratio, origin load, stampede risk and memory of a TTL cache, and gate on them.

Usage:
    # one class of keys, from flags
    python3 scripts/cache_calc.py --rate R --ttl SECONDS [--refill-ms MS] [--keys N]
                                  [--value-bytes B] [--key-bytes B] [--overhead-bytes B] [--coalesce]
                                  [--min-hit-ratio X] [--max-origin-rps X] [--max-stampede X]
                                  [--max-memory-mb X] [--json]
    # several classes of keys (hot, warm, long tail) from a file
    python3 scripts/cache_calc.py PROFILE.yaml [--json]

Profile file (YAML or JSON); command-line gates override the file's gates:

    name: product-catalog
    ttl_s: 300                 # default TTL for every class
    refill_ms: 80              # time from a miss to the value being in the cache (origin latency + write)
    coalescing: false          # true when concurrent misses for one key share a single origin call
    classes:
      - name: hot
        keys: 2000             # number of distinct keys in this class
        rate_per_key: 5        # requests per second per key (mean)
        value_bytes: 2048      # serialized value size
        key_bytes: 40          # optional, default 0
        overhead_bytes: 64     # optional per-entry overhead of your cache; measure it (default 0)
        ttl_s: 60              # optional per-class override
    gates:                     # all optional
      min_hit_ratio: 0.9
      max_origin_rps: 500
      max_stampede: 1.0        # expected extra origin calls per key expiry
      max_memory_mb: 512

Model and assumptions (state them when you quote the numbers):
  * Requests for one key arrive as a Poisson process with rate lambda (mean lambda per second).
  * A request that finds no valid entry is a miss and starts a refill that takes R seconds. The
    entry becomes readable at R and expires T seconds after it was written (TTL counted from the
    write). The next request after expiry is a miss again.
  * Without coalescing, every request that arrives during the R-second refill also misses and calls
    the origin. With coalescing (single flight / request collapsing) they wait for the one call.
  * Capacity eviction and write-time invalidation are not modelled; both lower the real hit ratio.
    If duplicate refills reset the TTL, the real hit ratio is slightly higher and origin load
    slightly lower than computed here, so these figures are conservative for that case.

Derivation (renewal-reward over one expiry cycle). A cycle starts with a miss at time 0. The entry
is valid from R to R + T. By memorylessness the first request after R + T arrives 1/lambda later on
average, so E[cycle] = R + T + 1/lambda and the expected number of requests per cycle is
lambda * E[cycle] = 1 + lambda*R + lambda*T, of which lambda*T are hits:

    hit_ratio      = lambda*T / (1 + lambda*R + lambda*T)        (R = 0 gives lambda*T / (1 + lambda*T))
    origin_calls   = 1 + lambda*R  per cycle without coalescing, 1 with coalescing
    origin_rps     = lambda * origin_calls / (1 + lambda*R + lambda*T)   per key
    stampede       = lambda*R  expected extra origin calls per expiry (0 with coalescing)
    p_stampede     = 1 - exp(-lambda*R)   probability that at least one other request arrives during a refill
    resident_frac  = T / (R + T + 1/lambda)   share of time a key holds a valid entry
    memory_bytes   = keys * resident_frac * (key_bytes + value_bytes + overhead_bytes)   (expected)
    memory_max     = keys * (key_bytes + value_bytes + overhead_bytes)   (every key cached at once)

Totals weight each class by its request rate (keys * lambda). The formulas were checked against an
event simulation; they are exact under the assumptions above.

Gates (FAIL when broken; without any gate the first line is RESULT: and the exit code is 0):
  min_hit_ratio   overall hit ratio below the value
  max_origin_rps  total origin calls per second above the value
  max_stampede    any class's expected extra origin calls per expiry above the value
  max_memory_mb   expected memory (MiB, 1 MiB = 1048576 bytes) above the value

Exit codes: 0 pass (or no gates), 1 a gate failed, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

TOOL = "cache-calc"
MIB = 1048576


class InputProblem(Exception):
    pass


def number(value, label: str, minimum: float = 0.0, strict: bool = False) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or math.isnan(value) or math.isinf(value):
        raise InputProblem(f"{label} must be a number, got {value!r}")
    if value < minimum or (strict and value == minimum):
        raise InputProblem(f"{label} must be {'>' if strict else '>='} {minimum:g}, got {value!r}")
    return float(value)


def integer(value, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise InputProblem(f"{label} must be an integer >= 1, got {value!r}")
    return value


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
        raise InputProblem("the profile must be a mapping with a 'classes' list")
    return data


def parse_profile(data: dict) -> dict:
    name = str(data.get("name") or "cache")
    default_ttl = data.get("ttl_s")
    refill_ms = number(data.get("refill_ms", 0), "refill_ms")
    coalescing = data.get("coalescing", False)
    if not isinstance(coalescing, bool):
        raise InputProblem("coalescing must be true or false")
    raw = data.get("classes")
    if not isinstance(raw, list) or not raw:
        raise InputProblem("'classes' must be a non-empty list")
    classes, seen = [], set()
    for i, c in enumerate(raw, 1):
        label = f"classes[{i}]"
        if not isinstance(c, dict):
            raise InputProblem(f"{label} must be a mapping")
        cname = str(c.get("name") or f"class-{i}")
        if cname in seen:
            raise InputProblem(f"{label}: duplicate class name '{cname}'")
        seen.add(cname)
        ttl = c.get("ttl_s", default_ttl)
        if ttl is None:
            raise InputProblem(f"{label}: ttl_s is missing (set it on the class or at the top level)")
        classes.append({
            "name": cname,
            "keys": integer(c.get("keys", 1), f"{label}.keys"),
            "rate_per_key": number(c.get("rate_per_key"), f"{label}.rate_per_key", 0.0, strict=True),
            "ttl_s": number(ttl, f"{label}.ttl_s", 0.0, strict=True),
            "value_bytes": number(c.get("value_bytes", 0), f"{label}.value_bytes"),
            "key_bytes": number(c.get("key_bytes", 0), f"{label}.key_bytes"),
            "overhead_bytes": number(c.get("overhead_bytes", 0), f"{label}.overhead_bytes"),
        })
    gates = data.get("gates") or {}
    if not isinstance(gates, dict):
        raise InputProblem("'gates' must be a mapping")
    unknown = set(gates) - {"min_hit_ratio", "max_origin_rps", "max_stampede", "max_memory_mb"}
    if unknown:
        raise InputProblem(f"unknown gate(s): {', '.join(sorted(unknown))}")
    return {"name": name, "refill_ms": refill_ms, "coalescing": coalescing, "classes": classes, "gates": dict(gates)}


def compute(profile: dict) -> dict:
    R = profile["refill_ms"] / 1000.0
    co = profile["coalescing"]
    rows = []
    total_rate = total_hits = total_origin = mem = mem_max = 0.0
    for c in profile["classes"]:
        lam, T, n = c["rate_per_key"], c["ttl_s"], c["keys"]
        denom = 1 + lam * R + lam * T
        hit = lam * T / denom
        calls = 1.0 if co else 1 + lam * R
        origin_per_key = lam * calls / denom
        stampede = 0.0 if co else lam * R
        p_stampede = 0.0 if co else 1 - math.exp(-lam * R)
        resident = T / (R + T + 1 / lam)
        entry = c["key_bytes"] + c["value_bytes"] + c["overhead_bytes"]
        rows.append({
            "name": c["name"], "keys": n, "rate_per_key": lam, "ttl_s": T,
            "requests_per_s": round(n * lam, 6), "hit_ratio": round(hit, 6),
            "origin_rps": round(n * origin_per_key, 6), "stampede_extra_calls": round(stampede, 6),
            "p_stampede": round(p_stampede, 6), "resident_fraction": round(resident, 6),
            "memory_mb": round(n * resident * entry / MIB, 6), "memory_max_mb": round(n * entry / MIB, 6),
        })
        total_rate += n * lam
        total_hits += n * lam * hit
        total_origin += n * origin_per_key
        mem += n * resident * entry
        mem_max += n * entry
    return {
        "classes": rows,
        "totals": {"requests_per_s": round(total_rate, 6), "hit_ratio": round(total_hits / total_rate, 6),
                   "origin_rps": round(total_origin, 6), "memory_mb": round(mem / MIB, 6),
                   "memory_max_mb": round(mem_max / MIB, 6),
                   "max_stampede_extra_calls": max(r["stampede_extra_calls"] for r in rows)},
    }


def check_gates(result: dict, gates: dict) -> list[dict]:
    t = result["totals"]
    findings = []
    for key, value in sorted(gates.items()):
        if value is None:
            continue
        limit = number(value, f"gate {key}")
        if key == "min_hit_ratio":
            if limit > 1:
                raise InputProblem("gate min_hit_ratio must be between 0 and 1")
            if t["hit_ratio"] < limit:
                findings.append({"gate": key, "limit": limit, "actual": t["hit_ratio"],
                                 "message": f"hit ratio {t['hit_ratio']:.4f} < {limit:g}; raise the TTL or cache fewer, hotter keys"})
        elif key == "max_origin_rps" and t["origin_rps"] > limit:
            findings.append({"gate": key, "limit": limit, "actual": t["origin_rps"],
                             "message": f"origin load {t['origin_rps']:.2f}/s > {limit:g}/s"})
        elif key == "max_stampede":
            for r in result["classes"]:
                if r["stampede_extra_calls"] > limit:
                    findings.append({"gate": key, "limit": limit, "actual": r["stampede_extra_calls"],
                                     "message": f"class {r['name']}: {r['stampede_extra_calls']:.2f} extra origin calls per "
                                                f"expiry > {limit:g}; coalesce concurrent misses or refresh before expiry"})
        elif key == "max_memory_mb" and t["memory_mb"] > limit:
            findings.append({"gate": key, "limit": limit, "actual": t["memory_mb"],
                             "message": f"expected memory {t['memory_mb']:.1f} MiB > {limit:g} MiB"})
    return findings


def render(report: dict) -> str:
    t = report["totals"]
    summary = (f"{report['name']}: hit ratio {t['hit_ratio']:.4f}, origin {t['origin_rps']:.2f}/s of "
               f"{t['requests_per_s']:.2f}/s, memory {t['memory_mb']:.1f} MiB (max {t['memory_max_mb']:.1f} MiB), "
               f"worst stampede {t['max_stampede_extra_calls']:.2f} extra calls/expiry")
    if not report["gated"]:
        head = f"RESULT: {summary}"
    elif report["ok"]:
        head = f"PASS: {summary}"
    else:
        head = f"FAIL: {len(report['findings'])} gate(s) broken; {summary}"
    lines = [head, f"refill {report['refill_ms']:g} ms, coalescing {'on' if report['coalescing'] else 'off'}",
             "class            keys   req/s/key   ttl_s   hit_ratio   origin/s   stampede   p_stampede   mem_MiB"]
    for r in report["classes"]:
        lines.append(f"{r['name'][:14]:<14} {r['keys']:>6}  {r['rate_per_key']:>10g}  {r['ttl_s']:>6g}  "
                     f"{r['hit_ratio']:>10.4f}  {r['origin_rps']:>9.3f}  {r['stampede_extra_calls']:>9.3f}  "
                     f"{r['p_stampede']:>11.4f}  {r['memory_mb']:>8.2f}")
    for f in report["findings"]:
        lines.append(f"[FAIL] {f['gate']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("profile", nargs="?", type=Path, help="YAML or JSON profile with key classes")
    parser.add_argument("--rate", type=float, help="requests per second per key (single class)")
    parser.add_argument("--ttl", type=float, help="TTL in seconds (single class)")
    parser.add_argument("--keys", type=int, default=1, help="number of keys (single class, default 1)")
    parser.add_argument("--refill-ms", type=float, help="miss-to-cached time in ms (default 0, or the file's)")
    parser.add_argument("--value-bytes", type=float, default=0.0)
    parser.add_argument("--key-bytes", type=float, default=0.0)
    parser.add_argument("--overhead-bytes", type=float, default=0.0)
    parser.add_argument("--coalesce", action="store_true", help="concurrent misses share one origin call")
    parser.add_argument("--min-hit-ratio", type=float)
    parser.add_argument("--max-origin-rps", type=float)
    parser.add_argument("--max-stampede", type=float)
    parser.add_argument("--max-memory-mb", type=float)
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.profile is not None:
            if args.rate is not None or args.ttl is not None:
                raise InputProblem("give either a profile file or --rate/--ttl, not both")
            profile = parse_profile(load(args.profile))
            if args.refill_ms is not None:
                profile["refill_ms"] = number(args.refill_ms, "--refill-ms")
            if args.coalesce:
                profile["coalescing"] = True
        else:
            if args.rate is None or args.ttl is None:
                raise InputProblem("give a profile file, or both --rate and --ttl")
            profile = parse_profile({
                "name": "single key class", "refill_ms": args.refill_ms or 0.0, "coalescing": args.coalesce,
                "classes": [{"name": "keys", "keys": args.keys, "rate_per_key": args.rate, "ttl_s": args.ttl,
                             "value_bytes": args.value_bytes, "key_bytes": args.key_bytes,
                             "overhead_bytes": args.overhead_bytes}]})
        for flag, key in (("min_hit_ratio", "min_hit_ratio"), ("max_origin_rps", "max_origin_rps"),
                          ("max_stampede", "max_stampede"), ("max_memory_mb", "max_memory_mb")):
            value = getattr(args, flag)
            if value is not None:
                profile["gates"][key] = value
        result = compute(profile)
        findings = check_gates(result, profile["gates"])
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    gated = any(v is not None for v in profile["gates"].values())
    report = {"schema_version": 1, "tool": TOOL, "ok": not findings, "gated": gated, "name": profile["name"],
              "refill_ms": profile["refill_ms"], "coalescing": profile["coalescing"],
              "gates": {k: v for k, v in sorted(profile["gates"].items()) if v is not None},
              **result, "findings": findings}
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
