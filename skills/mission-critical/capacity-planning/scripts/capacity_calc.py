#!/usr/bin/env python3
"""Size a service fleet with Little's law, utilisation and Erlang C, including N+1 and zone loss.

Usage:
    # size only (prints RESULT:)
    python3 scripts/capacity_calc.py --rate 1200 --service-ms 40 --workers-per-instance 8
                                     [--target-utilisation 0.7] [--zones 3] [--max-wait-ms 5]
    # check a deployment (prints PASS:/FAIL:)
    python3 scripts/capacity_calc.py --rate 1200 --service-ms 40 --workers-per-instance 8 --instances 12
                                     [--zones 3] [--survive zone] [--max-utilisation 0.7] [--max-wait-ms 5]
    # the same from a plan file (keys = option names with underscores)
    python3 scripts/capacity_calc.py PLAN.yaml [--json]

Inputs:
  rate_per_s            peak arrival rate (requests per second) for the whole fleet
  service_ms            mean time one worker spends on one request (busy time, not wall time spent waiting
                        on a remote call unless the worker is blocked for it)
  workers_per_instance  requests one instance serves at the same time (cores for CPU-bound work, worker
                        threads or concurrency limit otherwise); default 1
  instances             deployed instances to check; omit to size only
  zones                 zones the instances are spread over evenly; default 1
  target_utilisation    utilisation to size for; default 0.7 (a starting policy, not a standard)
  queue                 per-instance (default: each instance has its own queue and gets rate/instances,
                        as behind a load balancer) or shared (one queue feeds every worker)
Gates (only with instances):
  max_utilisation       FAIL when utilisation exceeds it
  max_wait_ms           FAIL when the Erlang C mean queueing delay exceeds it
  survive               none | instance | zone: FAIL when, after losing one instance or the largest zone,
                        the survivors are unstable (utilisation >= 1) or exceed max_utilisation /
                        max_wait_ms when those are set
  Utilisation >= 1 at the deployed size is always a FAIL (the queue grows without bound).

Formulas (lambda = rate, S = service time, c = workers):
  offered load      A = lambda x S                      Little's law applied to the workers: mean busy workers
  utilisation       rho = A / c                         stable only when rho < 1
  Erlang B          B(0) = 1, B(j) = A B(j-1) / (j + A B(j-1))     numerically stable recursion
  Erlang C          C(c, A) = c B(c) / (c - A (1 - B(c)))         probability an arrival waits (M/M/c)
                    equal to [A^c/(c! (1-rho))] / [sum_{j<c} A^j/j! + A^c/(c! (1-rho))]
  mean wait         Wq = C(c, A) x S / (c - A)          = C / (c mu - lambda), mu = 1/S
  response time     W = Wq + S;  in system L = lambda x W (Little's law)
  instances for target   n = ceil(A / (k x target)),  k = workers per instance
  N+1                    n + 1 (one instance can fail or be drained and the rest stay at target)
  zone loss              smallest n with (n - ceil(n / zones)) x k x target >= A  (lose the largest zone)
  wait target            smallest n whose Erlang C wait (per queue model) is <= max_wait_ms

Erlang C assumes Poisson arrivals, exponential service times and first-come-first-served queues;
real traffic is burstier, so treat its waits as optimistic and keep headroom.
Exit codes: 0 RESULT or PASS, 1 a gate failed, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML plans; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

TOOL = "capacity-calc"
DEFAULT_TARGET = 0.7
MAX_INSTANCES = 100000
EPS = 1e-9
KEYS = ("rate_per_s", "service_ms", "workers_per_instance", "instances", "zones", "target_utilisation",
        "queue", "max_utilisation", "max_wait_ms", "survive")


class InputProblem(Exception):
    pass


def erlang_c(c: int, a: float) -> float:
    """Probability that an arrival waits in an M/M/c queue with offered load a (erlangs)."""
    if a <= 0:
        return 0.0
    if a >= c:
        return 1.0
    b = 1.0
    for j in range(1, c + 1):
        b = a * b / (j + a * b)
    return c * b / (c - a * (1 - b))


def queue_stats(rate: float, service_s: float, workers: int) -> dict:
    """Erlang C statistics for one queue served by `workers` workers."""
    a = rate * service_s
    rho = a / workers
    if rho >= 1 - EPS:
        return {"offered_load": a, "utilisation": rho, "stable": False,
                "p_wait": 1.0, "mean_wait_ms": None, "mean_response_ms": None, "in_system": None}
    c_prob = erlang_c(workers, a)
    wq = c_prob * service_s / (workers - a)
    w = wq + service_s
    return {"offered_load": a, "utilisation": rho, "stable": True, "p_wait": c_prob,
            "mean_wait_ms": wq * 1000, "mean_response_ms": w * 1000, "in_system": rate * w}


def deployment_stats(p: dict, instances: int) -> dict:
    k, rate, s = p["workers_per_instance"], p["rate_per_s"], p["service_ms"] / 1000
    if p["queue"] == "shared":
        stats = queue_stats(rate, s, instances * k)
    else:
        stats = queue_stats(rate / instances, s, k)
        if stats["in_system"] is not None:
            stats["in_system"] *= instances
    stats["instances"] = instances
    stats["workers"] = instances * k
    return stats


def wait_ok(stats: dict, max_wait_ms: float | None) -> bool:
    return stats["stable"] and (max_wait_ms is None or stats["mean_wait_ms"] <= max_wait_ms + EPS)


def size(p: dict) -> dict:
    a = p["rate_per_s"] * p["service_ms"] / 1000
    k, t, z = p["workers_per_instance"], p["target_utilisation"], p["zones"]
    n_target = max(1, math.ceil(a / (k * t) - EPS))
    n_zone = None
    if z > 1:
        n = max(z, n_target)
        while (n - math.ceil(n / z)) * k * t < a - EPS:
            n += 1
            if n > MAX_INSTANCES:
                raise InputProblem("more than 100000 instances needed; check the units")
        n_zone = n
    n_wait = None
    if p["max_wait_ms"] is not None:
        n = math.floor(a / k) + 1  # fewest instances with utilisation < 1 in either queue model
        while not wait_ok(deployment_stats(p, n), p["max_wait_ms"]):
            n += 1
            if n > MAX_INSTANCES:
                raise InputProblem("more than 100000 instances needed; check the units")
        n_wait = n
    return {"offered_load": a, "min_stable_workers": math.floor(a) + 1, "instances_for_target": n_target,
            "instances_n_plus_1": n_target + 1, "instances_zone_loss": n_zone, "instances_for_wait": n_wait}


def number(value, label: str, *, minimum: float = 0.0, strict: bool = True, integer: bool = False,
           maximum: float | None = None):
    if value is None:
        raise InputProblem(f"{label} is required")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputProblem(f"{label} must be a number, got {value!r}")
    if integer and not float(value).is_integer():
        raise InputProblem(f"{label} must be a whole number, got {value!r}")
    if (strict and value <= minimum) or (not strict and value < minimum):
        raise InputProblem(f"{label} must be {'>' if strict else '>='} {minimum:g}, got {value!r}")
    if maximum is not None and value > maximum:
        raise InputProblem(f"{label} must be <= {maximum:g}, got {value!r}")
    return int(value) if integer else float(value)


def validate(raw: dict) -> dict:
    p = {
        "rate_per_s": number(raw.get("rate_per_s"), "rate_per_s"),
        "service_ms": number(raw.get("service_ms"), "service_ms"),
        "workers_per_instance": number(raw.get("workers_per_instance", 1), "workers_per_instance", minimum=1,
                                       strict=False, integer=True),
        "instances": None,
        "zones": number(raw.get("zones", 1), "zones", minimum=1, strict=False, integer=True),
        "target_utilisation": number(raw.get("target_utilisation", DEFAULT_TARGET), "target_utilisation",
                                     maximum=1),
        "queue": raw.get("queue", "per-instance"),
        "max_utilisation": None,
        "max_wait_ms": None,
        "survive": raw.get("survive", "none"),
    }
    if raw.get("instances") is not None:
        p["instances"] = number(raw["instances"], "instances", minimum=1, strict=False, integer=True)
    if raw.get("max_utilisation") is not None:
        p["max_utilisation"] = number(raw["max_utilisation"], "max_utilisation", maximum=1)
    if raw.get("max_wait_ms") is not None:
        p["max_wait_ms"] = number(raw["max_wait_ms"], "max_wait_ms", strict=False)
    if p["queue"] not in ("per-instance", "shared"):
        raise InputProblem("queue must be per-instance or shared")
    if p["survive"] not in ("none", "instance", "zone"):
        raise InputProblem("survive must be none, instance or zone")
    if p["survive"] == "zone" and p["zones"] < 2:
        raise InputProblem("survive: zone needs zones >= 2")
    if p["instances"] is None and (p["max_utilisation"] is not None or p["survive"] != "none"):
        raise InputProblem("max_utilisation and survive check a deployment: give instances too")
    if p["instances"] is not None and p["survive"] == "instance" and p["instances"] < 2:
        raise InputProblem("survive: instance needs at least 2 instances")
    if p["instances"] is not None and p["instances"] < p["zones"]:
        raise InputProblem("instances must be at least zones (one per zone)")
    return p


def check(p: dict) -> tuple[list[dict], dict | None, dict | None]:
    findings = []

    def add(severity, rule, message):
        findings.append({"severity": severity, "rule": rule, "message": message})

    n = p["instances"]
    current = deployment_stats(p, n)
    if not current["stable"]:
        add("FAIL", "unstable", f"utilisation {current['utilisation']:.3f} >= 1 at {n} instances: the queue grows "
                                "without bound")
    else:
        if p["max_utilisation"] is not None and current["utilisation"] > p["max_utilisation"] + EPS:
            add("FAIL", "utilisation", f"utilisation {current['utilisation']:.3f} > max {p['max_utilisation']:g} "
                                       f"at {n} instances")
        if p["max_wait_ms"] is not None and current["mean_wait_ms"] > p["max_wait_ms"] + EPS:
            add("FAIL", "wait", f"mean queueing delay {current['mean_wait_ms']:.2f} ms > max {p['max_wait_ms']:g} ms "
                                f"at {n} instances")
    degraded = None
    if p["survive"] != "none":
        lost = 1 if p["survive"] == "instance" else math.ceil(n / p["zones"])
        label = "one instance" if p["survive"] == "instance" else f"the largest zone ({lost} instances)"
        degraded = deployment_stats(p, n - lost)
        degraded["lost"] = lost
        if not degraded["stable"]:
            add("FAIL", "survive", f"after losing {label}, {n - lost} instances run at utilisation "
                                   f"{degraded['utilisation']:.3f} >= 1: the queue grows without bound")
        else:
            if p["max_utilisation"] is not None and degraded["utilisation"] > p["max_utilisation"] + EPS:
                add("FAIL", "survive", f"after losing {label}, utilisation {degraded['utilisation']:.3f} > max "
                                       f"{p['max_utilisation']:g}")
            if p["max_wait_ms"] is not None and degraded["mean_wait_ms"] > p["max_wait_ms"] + EPS:
                add("FAIL", "survive", f"after losing {label}, mean queueing delay {degraded['mean_wait_ms']:.2f} ms "
                                       f"> max {p['max_wait_ms']:g} ms")
    return findings, current, degraded


def rounded(stats: dict | None) -> dict | None:
    if stats is None:
        return None
    out = {}
    for key, value in stats.items():
        out[key] = round(value, 6) if isinstance(value, float) else value
    return out


def analyse(p: dict) -> dict:
    sizing = size(p)
    findings, current, degraded = ([], None, None)
    if p["instances"] is not None:
        findings, current, degraded = check(p)
    ok = not findings
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "mode": "check" if p["instances"] else "size",
            "inputs": p, "sizing": rounded(sizing), "deployment": rounded(current), "degraded": rounded(degraded),
            "findings": findings}


def fmt_stats(stats: dict) -> str:
    if not stats["stable"]:
        return f"utilisation {stats['utilisation']:.3f} (unstable)"
    return (f"utilisation {stats['utilisation']:.3f}, P(wait) {stats['p_wait']:.4f}, mean wait "
            f"{stats['mean_wait_ms']:.2f} ms, mean response {stats['mean_response_ms']:.2f} ms, "
            f"in system {stats['in_system']:.2f}")


def render(report: dict) -> str:
    p, s = report["inputs"], report["sizing"]
    if report["mode"] == "size":
        verdict = "RESULT"
        head = (f"{s['instances_for_target']} instances at target {p['target_utilisation']:g} "
                f"({s['instances_n_plus_1']} with N+1)")
    else:
        verdict = "PASS" if report["ok"] else "FAIL"
        d = report["deployment"]
        head = (f"{p['instances']} instances at utilisation {d['utilisation']:.3f}"
                f"{', survives ' + p['survive'] + ' loss' if p['survive'] != 'none' and report['ok'] else ''}: "
                f"{len(report['findings'])} fail")
    lines = [f"{verdict}: {head}"]
    lines.append(f"load: {p['rate_per_s']:g}/s x {p['service_ms']:g} ms = {s['offered_load']:.3f} erlangs "
                 f"(busy workers); {p['workers_per_instance']} workers per instance; queue {p['queue']}")
    lines.append(f"sizing: >= {s['min_stable_workers']} workers to be stable; {s['instances_for_target']} instances "
                 f"for utilisation <= {p['target_utilisation']:g}; {s['instances_n_plus_1']} with N+1")
    if s["instances_zone_loss"] is not None:
        lines.append(f"zone loss: {s['instances_zone_loss']} instances over {p['zones']} zones keep utilisation <= "
                     f"{p['target_utilisation']:g} after losing the largest zone")
    if s["instances_for_wait"] is not None:
        lines.append(f"wait target: {s['instances_for_wait']} instances keep the Erlang C mean wait <= "
                     f"{p['max_wait_ms']:g} ms")
    if report["deployment"]:
        lines.append(f"at {p['instances']} instances: {fmt_stats(report['deployment'])}")
    if report["degraded"]:
        d = report["degraded"]
        lines.append(f"after losing {d['lost']}: {d['instances']} instances: {fmt_stats(d)}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['message']}")
    return "\n".join(lines)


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
        raise InputProblem("the plan must be a mapping")
    unknown = sorted(set(data) - set(KEYS) - {"name"})
    if unknown:
        raise InputProblem(f"unknown plan keys: {', '.join(unknown)}")
    return data


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("plan", nargs="?", type=Path, help="YAML or JSON plan (instead of flags)")
    parser.add_argument("--rate", dest="rate_per_s", type=float, help="peak requests per second, whole fleet")
    parser.add_argument("--service-ms", type=float, help="mean busy time per request on one worker")
    parser.add_argument("--workers-per-instance", type=int, help="concurrent requests per instance (default 1)")
    parser.add_argument("--instances", type=int, help="deployed instances to check")
    parser.add_argument("--zones", type=int, help="zones the instances are spread over (default 1)")
    parser.add_argument("--target-utilisation", type=float, help="utilisation to size for (default 0.7)")
    parser.add_argument("--queue", choices=["per-instance", "shared"], help="queue model (default per-instance)")
    parser.add_argument("--max-utilisation", type=float, help="gate: maximum utilisation at --instances")
    parser.add_argument("--max-wait-ms", type=float, help="gate/sizing: maximum Erlang C mean wait")
    parser.add_argument("--survive", choices=["none", "instance", "zone"], help="gate: failure to survive")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    flags = {k: getattr(args, k) for k in KEYS if getattr(args, k) is not None}
    try:
        if args.plan is not None:
            if flags:
                raise InputProblem("give either a PLAN file or flags, not both")
            raw = load(args.plan)
        else:
            raw = flags
        p = validate(raw)
        report = analyse(p)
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
