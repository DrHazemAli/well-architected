#!/usr/bin/env python3
"""Check that per-stage latency budgets add up to an end-to-end latency SLO, tail included.

Usage:
    python3 scripts/latency_budget.py BUDGET.yaml [--json]

Input (YAML or JSON): the SLO, and the request's stages as a tree of serial and parallel groups.
A leaf stage has a name and budget_ms (its latency at stage_percentile), optionally observed_ms
(measured at the same percentile) and its own percentile.

    name: checkout
    slo: {percentile: 99, latency_ms: 800}   # 99% of requests within 800 ms
    stage_percentile: 99.9                   # default percentile of every stage budget
    stages:
      serial:
        - {name: edge, budget_ms: 30}
        - parallel:                          # fan-out: waits for the slowest branch
            - {name: pricing, budget_ms: 180, observed_ms: 140}
            - {name: inventory, budget_ms: 150}
        - {name: payment, budget_ms: 400, percentile: 99.95}

Arithmetic:
  budget(serial)   = sum of the children's budgets      (stages run one after another)
  budget(parallel) = max of the children's budgets      (the slowest branch decides)
  critical path    = the leaves that make up budget(root)

Tail coverage (why per-stage p99s do not add up to an end-to-end p99):
  If every leaf finishes within its budget, the request finishes within budget(root), for serial
  and parallel groups alike. By the union bound (Boole's inequality), the chance that some leaf
  exceeds its budget is at most sum(1 - p_i), whatever the correlation between stages, so
      P(request <= budget(root)) >= 1 - sum over leaves of (1 - p_i / 100)
  Six stages budgeted at p99 therefore only guarantee 94% of requests, not 99%. To prove an
  end-to-end percentile P with k leaves, budget each leaf at 1 - (1 - P) / k or higher.

Rules (FAIL makes the exit code 1):
  FAIL over-slo       budget(root) > slo.latency_ms
  FAIL tail-coverage  the guaranteed share 1 - sum(1 - p_i) is below slo.percentile; the budgets do
                      not prove the SLO (it may still be met, but nothing here shows it)
  FAIL over-budget    a leaf's observed_ms exceeds its budget_ms
Limits: every source of latency must be a stage (network hops, queueing, serialization, retries);
time that is not listed is assumed to be zero. Percentiles of different time windows do not mix.
Exit codes: 0 pass, 1 a FAIL rule fired, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "latency-budget"
EPS = 1e-9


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
        raise InputProblem("the file must contain a mapping with 'slo' and 'stages'")
    return data


def positive(value, label: str) -> float:
    if value is None:
        raise InputProblem(f"{label} is required")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        raise InputProblem(f"{label} must be a number > 0, got {value!r}")
    return float(value)


def pct(value, label: str) -> float:
    value = positive(value, label)
    if value >= 100:
        raise InputProblem(f"{label} must be a percentile below 100, got {value!r}")
    return value


def parse_node(raw, label: str, default_pct: float, names: set[str]) -> dict:
    if not isinstance(raw, dict):
        raise InputProblem(f"{label} must be a mapping")
    kinds = [k for k in ("serial", "parallel") if k in raw]
    if len(kinds) > 1:
        raise InputProblem(f"{label} has both serial and parallel; nest one inside the other")
    if kinds:
        kind = kinds[0]
        children = raw[kind]
        if not isinstance(children, list) or not children:
            raise InputProblem(f"{label}.{kind} must be a non-empty list")
        if "budget_ms" in raw:
            raise InputProblem(f"{label} is a {kind} group; put budget_ms on its stages")
        return {"kind": kind, "name": raw.get("name"),
                "children": [parse_node(c, f"{label}.{kind}[{i}]", default_pct, names)
                             for i, c in enumerate(children, 1)]}
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        raise InputProblem(f"{label} needs a name and budget_ms, or a serial/parallel list")
    if name in names:
        raise InputProblem(f"duplicate stage name '{name}'")
    names.add(name)
    leaf = {"kind": "stage", "name": name,
            "budget_ms": positive(raw.get("budget_ms"), f"stage '{name}' budget_ms"),
            "percentile": pct(raw.get("percentile", default_pct), f"stage '{name}' percentile"),
            "observed_ms": None}
    if raw.get("observed_ms") is not None:
        leaf["observed_ms"] = positive(raw["observed_ms"], f"stage '{name}' observed_ms")
    return leaf


def evaluate(node: dict) -> tuple[float, list[str]]:
    """Return (budget, critical path leaf names) for a node."""
    if node["kind"] == "stage":
        return node["budget_ms"], [node["name"]]
    results = [evaluate(c) for c in node["children"]]
    if node["kind"] == "serial":
        return sum(r[0] for r in results), [n for r in results for n in r[1]]
    best = max(results, key=lambda r: r[0])  # first maximum wins: stable for equal budgets
    return best


def leaves(node: dict) -> list[dict]:
    if node["kind"] == "stage":
        return [node]
    return [leaf for c in node["children"] for leaf in leaves(c)]


def analyse(data: dict) -> dict:
    slo = data.get("slo")
    if not isinstance(slo, dict):
        raise InputProblem("'slo' must be a mapping with percentile and latency_ms")
    slo_pct = pct(slo.get("percentile"), "slo.percentile")
    slo_ms = positive(slo.get("latency_ms"), "slo.latency_ms")
    default_pct = pct(data.get("stage_percentile", slo_pct), "stage_percentile")
    if "stages" not in data:
        raise InputProblem("'stages' is required")
    root = parse_node(data["stages"], "stages", default_pct, set())
    total, critical = evaluate(root)
    stage_list = leaves(root)
    miss = sum(1 - s["percentile"] / 100 for s in stage_list)
    coverage = max(0.0, 1 - miss) * 100
    needed = 100 - (100 - slo_pct) / len(stage_list)
    findings = []
    if total > slo_ms + EPS:
        findings.append({"severity": "FAIL", "rule": "over-slo", "where": " -> ".join(critical),
                         "message": f"critical path budget {total:g} ms exceeds the p{slo_pct:g} SLO of {slo_ms:g} ms "
                                    f"by {total - slo_ms:g} ms"})
    if coverage + EPS < slo_pct:
        findings.append({"severity": "FAIL", "rule": "tail-coverage", "where": f"{len(stage_list)} stages",
                         "message": f"stage budgets guarantee only {coverage:.3f}% of requests within {total:g} ms "
                                    f"(union bound), below the SLO's {slo_pct:g}%; budget every stage at "
                                    f"p{needed:.4g} or higher, or merge stages"})
    for s in stage_list:
        if s["observed_ms"] is not None and s["observed_ms"] > s["budget_ms"] + EPS:
            findings.append({"severity": "FAIL", "rule": "over-budget", "where": s["name"],
                             "message": f"observed p{s['percentile']:g} {s['observed_ms']:g} ms > budget "
                                        f"{s['budget_ms']:g} ms"})
    findings.sort(key=lambda f: (f["rule"], f["where"]))
    return {
        "schema_version": 1, "tool": TOOL, "ok": not findings,
        "name": str(data.get("name") or "request"),
        "slo": {"percentile": slo_pct, "latency_ms": slo_ms},
        "budget_ms": total, "slack_ms": slo_ms - total, "critical_path": critical,
        "guaranteed_percentile": round(coverage, 6), "stage_percentile_needed": round(needed, 6),
        "stages": [{k: s[k] for k in ("name", "budget_ms", "percentile", "observed_ms")} for s in stage_list],
        "findings": findings,
    }


def render(report: dict) -> str:
    verdict = "PASS" if report["ok"] else "FAIL"
    slo = report["slo"]
    lines = [f"{verdict}: {report['name']}: budget {report['budget_ms']:g} ms of p{slo['percentile']:g} "
             f"{slo['latency_ms']:g} ms (slack {report['slack_ms']:g} ms), guaranteed "
             f"{report['guaranteed_percentile']:.3f}%: {len(report['findings'])} fail",
             "critical path: " + " -> ".join(report["critical_path"]),
             f"stages needed at p{report['stage_percentile_needed']:.4g} or higher to prove p{slo['percentile']:g}",
             "stage                 budget_ms  percentile  observed_ms"]
    for s in report["stages"]:
        observed = "-" if s["observed_ms"] is None else f"{s['observed_ms']:g}"
        lines.append(f"{s['name']:<20} {s['budget_ms']:>10g}  {s['percentile']:>10g}  {observed:>11}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("budget", type=Path, help="YAML or JSON latency budget")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        report = analyse(load(args.budget))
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
