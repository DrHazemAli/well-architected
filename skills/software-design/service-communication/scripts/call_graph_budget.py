#!/usr/bin/env python3
"""Check a graph of synchronous service calls against latency, availability, depth and fan-out budgets.

Usage:
    python3 scripts/call_graph_budget.py GRAPH.yaml [--json]

Input: a YAML (or JSON) file:

    name: storefront
    services:
      gateway:
        latency_ms: 5            # p99 of the service's own work, excluding its downstream calls
        availability: 0.9999     # fraction of requests the service itself answers correctly
        calls:                   # stages run one after another; calls inside a stage run in parallel
          - parallel: [catalog, pricing]
          - to: cart
            timeout_ms: 150      # optional: the caller stops waiting after this
          - to: recommendations
            optional: true       # a fallback exists; its failure does not fail the request
          - to: analytics
            async: true          # fire-and-forget or queued; not part of the synchronous path
      catalog: {latency_ms: 30, availability: 0.9995}
    entry_points:
      - service: gateway
        name: GET /product       # optional label
        latency_budget_ms: 250   # optional
        availability_target: 0.999   # optional
    limits:                      # optional, apply to every service reachable from an entry point
      max_depth: 3               # synchronous hops below the entry point
      max_fan_out: 4             # distinct synchronous callees of one service

A stage is a callee name, a mapping with `to`, or a mapping with `parallel` listing callees.

Formulas:
  * critical-path latency  L(s) = latency_ms(s) + sum over stages of max over the stage's synchronous
    calls of min(L(callee), timeout_ms). Adding p99s gives a conservative upper bound of the
    path's p99, not its exact p99; use it as a budget check, not a prediction.
  * composite availability  product of availability over the distinct services reachable through
    required (non-optional) synchronous calls, entry point included. Serial dependencies multiply
    (Azure Well-Architected: "a composite SLO value is a product distribution"); each service
    counts once and failures are assumed independent.
  * depth    longest chain of synchronous calls below the entry point.
  * fan-out  number of distinct synchronous callees of one service.
  * cycles   strongly connected components of the synchronous call graph with more than one service,
    or a service that calls itself.

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL sync-cycle      services call each other synchronously in a cycle (latency is unbounded and
                       one slow member can exhaust the others); entry points that reach it are not costed.
  FAIL latency         L(entry) > latency_budget_ms.
  FAIL availability    composite availability < availability_target.
  FAIL depth           depth > limits.max_depth.
  FAIL fan-out         a reachable service has more distinct synchronous callees than limits.max_fan_out.
  WARN timeout         a call's timeout_ms is below the callee's critical-path latency, so slow tail
                       requests time out (and the latency figure is capped by the timeout).
  WARN no-timeout      a required synchronous call has no timeout_ms.
  WARN unused          a service is not reachable from any entry point, even asynchronously.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "call-graph-budget"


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
        raise InputProblem("the file must contain a mapping with 'services' and 'entry_points'")
    return data


def number(value, label: str, low: float, high: float | None = None, integer: bool = False):
    ok = isinstance(value, (int, float)) and not isinstance(value, bool)
    if integer:
        ok = ok and isinstance(value, int)
    if not ok or value < low or (high is not None and value > high):
        rng = f">= {low}" if high is None else f"in [{low}, {high}]"
        raise InputProblem(f"{label} must be a{'n integer' if integer else ' number'} {rng}, got {value!r}")
    return value


def parse_call(raw, label: str) -> dict:
    if isinstance(raw, str):
        raw = {"to": raw}
    if not isinstance(raw, dict) or not isinstance(raw.get("to"), str) or not raw["to"]:
        raise InputProblem(f"{label} must be a service name or a mapping with 'to'")
    unknown = set(raw) - {"to", "timeout_ms", "optional", "async"}
    if unknown:
        raise InputProblem(f"{label} has unknown keys {sorted(unknown)}")
    call = {"to": raw["to"], "timeout_ms": None, "optional": False, "async": False}
    if raw.get("timeout_ms") is not None:
        call["timeout_ms"] = number(raw["timeout_ms"], f"{label}.timeout_ms", 1)
    for key in ("optional", "async"):
        if key in raw:
            if not isinstance(raw[key], bool):
                raise InputProblem(f"{label}.{key} must be true or false")
            call[key] = raw[key]
    return call


def parse(data: dict) -> tuple[str, dict, list, dict]:
    name = str(data.get("name") or "call graph")
    raw_services = data.get("services")
    if not isinstance(raw_services, dict) or not raw_services:
        raise InputProblem("'services' must map service names to their settings")
    services = {}
    for svc, raw in raw_services.items():
        label = f"services.{svc}"
        if not isinstance(raw, dict):
            raise InputProblem(f"{label} must be a mapping")
        stages = []
        for i, stage in enumerate(raw.get("calls") or [], 1):
            slabel = f"{label}.calls[{i}]"
            if isinstance(stage, dict) and "parallel" in stage:
                if set(stage) != {"parallel"} or not isinstance(stage["parallel"], list) or not stage["parallel"]:
                    raise InputProblem(f"{slabel}.parallel must be the only key and a non-empty list")
                stages.append([parse_call(c, f"{slabel}.parallel[{j}]") for j, c in enumerate(stage["parallel"], 1)])
            else:
                stages.append([parse_call(stage, slabel)])
        services[str(svc)] = {
            "latency_ms": number(raw.get("latency_ms"), f"{label}.latency_ms", 0),
            "availability": number(raw.get("availability"), f"{label}.availability", 0, 1),
            "stages": stages,
        }
    for svc, info in services.items():
        for stage in info["stages"]:
            for call in stage:
                if call["to"] not in services:
                    raise InputProblem(f"services.{svc} calls '{call['to']}', which is not listed under services")
    raw_entries = data.get("entry_points")
    if not isinstance(raw_entries, list) or not raw_entries:
        raise InputProblem("'entry_points' must be a non-empty list")
    entries = []
    for i, raw in enumerate(raw_entries, 1):
        label = f"entry_points[{i}]"
        if not isinstance(raw, dict) or raw.get("service") not in services:
            raise InputProblem(f"{label}.service must name a listed service")
        entry = {"service": raw["service"], "name": str(raw.get("name") or raw["service"]),
                 "latency_budget_ms": None, "availability_target": None}
        if raw.get("latency_budget_ms") is not None:
            entry["latency_budget_ms"] = number(raw["latency_budget_ms"], f"{label}.latency_budget_ms", 1)
        if raw.get("availability_target") is not None:
            entry["availability_target"] = number(raw["availability_target"], f"{label}.availability_target", 0, 1)
        entries.append(entry)
    limits = data.get("limits") or {}
    if not isinstance(limits, dict) or set(limits) - {"max_depth", "max_fan_out"}:
        raise InputProblem("'limits' accepts only max_depth and max_fan_out")
    limits = {k: number(v, f"limits.{k}", 1, integer=True) for k, v in sorted(limits.items())}
    return name, services, entries, limits


def sync_edges(services: dict) -> dict[str, list[str]]:
    return {s: sorted({c["to"] for st in info["stages"] for c in st if not c["async"]})
            for s, info in services.items()}


def cycles(edges: dict[str, list[str]]) -> list[list[str]]:
    """Tarjan's strongly connected components; returns cyclic components, sorted."""
    index, low, stack, on_stack, result, counter = {}, {}, [], set(), [], [0]

    def visit(v: str) -> None:
        index[v] = low[v] = counter[0]
        counter[0] += 1
        stack.append(v)
        on_stack.add(v)
        for w in edges[v]:
            if w not in index:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on_stack:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = []
            while True:
                w = stack.pop()
                on_stack.discard(w)
                comp.append(w)
                if w == v:
                    break
            if len(comp) > 1 or v in edges[v]:
                result.append(sorted(comp))

    sys.setrecursionlimit(max(1000, 4 * len(edges) + 100))
    for v in sorted(edges):
        if v not in index:
            visit(v)
    return sorted(result)


def reachable(start: str, edges: dict[str, list[str]]) -> set[str]:
    seen, todo = set(), [start]
    while todo:
        v = todo.pop()
        if v not in seen:
            seen.add(v)
            todo.extend(edges[v])
    return seen


def analyse(name: str, services: dict, entries: list, limits: dict) -> dict:
    findings = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    edges = sync_edges(services)
    cyc = cycles(edges)
    in_cycle = {s for comp in cyc for s in comp}
    tainted = {s for s in services if reachable(s, edges) & in_cycle}  # cannot be costed
    for comp in cyc:
        add("FAIL", "sync-cycle", ", ".join(comp),
            "these services reach each other through synchronous calls; break the cycle with an "
            "asynchronous message, a local copy of the data, or by merging the services")

    latency, depth = {}, {}

    def path_latency(s: str) -> float:
        if s not in latency:
            total = services[s]["latency_ms"]
            for stage in services[s]["stages"]:
                waits = [min(path_latency(c["to"]), c["timeout_ms"] or float("inf"))
                         for c in stage if not c["async"]]
                total += max(waits, default=0)
            latency[s] = total
        return latency[s]

    def path_depth(s: str) -> int:
        if s not in depth:
            depth[s] = max((1 + path_depth(t) for t in edges[s]), default=0)
        return depth[s]

    def critical(s: str) -> list[str]:
        parts = [f"{s} {fmt(services[s]['latency_ms'])}"]
        for stage in services[s]["stages"]:
            sync = [c for c in stage if not c["async"]]
            if not sync:
                continue
            slowest = max(sync, key=lambda c: (min(path_latency(c["to"]), c["timeout_ms"] or float("inf")), c["to"]))
            if slowest["timeout_ms"] is not None and slowest["timeout_ms"] < path_latency(slowest["to"]):
                parts.append(f"{slowest['to']} (capped at timeout {fmt(slowest['timeout_ms'])})")
            else:
                parts.extend(critical(slowest["to"]))
        return parts

    all_reached: set[str] = set()
    results = []
    for entry in entries:
        start = entry["service"]
        reach = reachable(start, edges)
        all_reached |= reach
        res = {"name": entry["name"], "service": start, "latency_budget_ms": entry["latency_budget_ms"],
               "availability_target": entry["availability_target"], "services_reached": len(reach)}
        if start in tainted:
            res.update({"costed": False, "latency_ms": None, "availability": None, "depth": None, "critical_path": []})
            results.append(res)
            continue
        required = {start}
        todo = [start]
        while todo:
            v = todo.pop()
            for stage in services[v]["stages"]:
                for c in stage:
                    if not c["async"] and not c["optional"] and c["to"] not in required:
                        required.add(c["to"])
                        todo.append(c["to"])
        availability = 1.0
        for s in sorted(required):
            availability *= services[s]["availability"]
        res.update({"costed": True, "latency_ms": round(path_latency(start), 3), "availability": round(availability, 8),
                    "required_services": sorted(required), "depth": path_depth(start), "critical_path": critical(start)})
        if entry["latency_budget_ms"] is not None and res["latency_ms"] > entry["latency_budget_ms"]:
            add("FAIL", "latency", entry["name"],
                f"critical path {fmt(res['latency_ms'])} ms exceeds the {fmt(entry['latency_budget_ms'])} ms budget")
        if entry["availability_target"] is not None and availability < entry["availability_target"]:
            add("FAIL", "availability", entry["name"],
                f"composite availability {pct(availability)} is below the {pct(entry['availability_target'])} target "
                f"({len(required)} required services multiply)")
        if "max_depth" in limits and res["depth"] > limits["max_depth"]:
            add("FAIL", "depth", entry["name"], f"{res['depth']} synchronous hops (limit {limits['max_depth']})")
        results.append(res)

    for s in sorted(all_reached):
        if "max_fan_out" in limits and len(edges[s]) > limits["max_fan_out"]:
            add("FAIL", "fan-out", s, f"{len(edges[s])} distinct synchronous callees (limit {limits['max_fan_out']})")
        for stage in services[s]["stages"]:
            for c in stage:
                if c["async"]:
                    continue
                edge = f"{s} -> {c['to']}"
                if c["timeout_ms"] is None and not c["optional"]:
                    add("WARN", "no-timeout", edge, "required synchronous call without timeout_ms")
                elif (c["timeout_ms"] is not None and c["to"] not in tainted
                      and c["timeout_ms"] < path_latency(c["to"])):
                    add("WARN", "timeout", edge,
                        f"timeout {fmt(c['timeout_ms'])} ms is below {c['to']}'s critical path "
                        f"{fmt(path_latency(c['to']))} ms; slow requests will time out")
    any_reach: set[str] = set()
    all_edges = {s: sorted({c["to"] for st in info["stages"] for c in st}) for s, info in services.items()}
    for entry in entries:
        any_reach |= reachable(entry["service"], all_edges)
    for s in sorted(set(services) - any_reach):
        add("WARN", "unused", s, "not reachable from any entry point")

    order = {"FAIL": 0, "WARN": 1}
    findings = sorted({json.dumps(f, sort_keys=True): f for f in findings}.values(),
                      key=lambda f: (order[f["severity"]], f["rule"], f["where"]))
    fan_out = {s: len(edges[s]) for s in sorted(all_reached)}
    return {"schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
            "graph": name, "limits": limits, "cycles": cyc, "entry_points": results,
            "fan_out": fan_out, "findings": findings}


def fmt(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else f"{value:.1f}"


def pct(value: float) -> str:
    return f"{value * 100:.4f}%"


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {report['graph']}: {fails} fail, {warns} warn"]
    for e in report["entry_points"]:
        if not e["costed"]:
            lines.append(f"{e['name']}: not costed (reaches a synchronous cycle)")
            continue
        budget = f" (budget {fmt(e['latency_budget_ms'])} ms)" if e["latency_budget_ms"] is not None else ""
        target = f" (target {pct(e['availability_target'])})" if e["availability_target"] is not None else ""
        lines.append(f"{e['name']}: critical path {fmt(e['latency_ms'])} ms{budget}, availability "
                     f"{pct(e['availability'])}{target}, depth {e['depth']}, {e['services_reached']} services reached")
        lines.append(f"  critical path: {' + '.join(e['critical_path'])}")
    worst = max(report["fan_out"].items(), key=lambda kv: (kv[1], kv[0]), default=None)
    if worst:
        lines.append(f"largest fan-out: {worst[0]} calls {worst[1]} service(s) synchronously")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("graph", type=Path, help="YAML or JSON call graph")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        report = analyse(*parse(load(args.graph)))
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
