#!/usr/bin/env python3
"""Quality gate for AI evaluation results: pass or fail a build on metric thresholds.

Usage:
    python3 skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py results.json thresholds.yaml
    python3 skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py results.json thresholds.yaml --markdown

results.json, any of these shapes:
  * {"metrics": {"groundedness.groundedness": 4.3, ...}}   (a top-level "metrics" object)
  * {"groundedness": 4.3, "violence_defect_rate": 0.0}      (a flat map of numbers)
  * [{"groundedness": 4, ...}, {"groundedness": 5, ...}]    (one row per test case; averaged)

thresholds.yaml:
    groundedness.groundedness: {min: 4.0}
    relevance.relevance:       {min: 3.5}
    violence_defect_rate:      {max: 0.0}
    latency_p95_ms:            {max: 2500, required: false}   # skip when the metric is absent

Exit 0 when every required threshold passes, 1 when any fails or a required metric is missing,
2 on bad input. Run it in CI after your evaluation step so a regression blocks the release.
Requires PyYAML; no network; same input gives the same output.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")


def load_metrics(path: Path) -> dict[str, float]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict) and isinstance(data.get("metrics"), dict):
        data = data["metrics"]
    if isinstance(data, list):
        sums: dict[str, list[float]] = {}
        for row in data:
            for k, v in row.items():
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    sums.setdefault(k, []).append(float(v))
        return {k: sum(v) / len(v) for k, v in sums.items()}
    if isinstance(data, dict):
        return {k: float(v) for k, v in data.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
    raise SystemExit(2)


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("results", type=Path)
    p.add_argument("thresholds", type=Path)
    p.add_argument("--markdown", action="store_true")
    a = p.parse_args(argv)
    try:
        metrics = load_metrics(a.results)
        rules = yaml.safe_load(a.thresholds.read_text(encoding="utf-8")) or {}
    except (OSError, ValueError, yaml.YAMLError) as exc:
        print(f"bad input: {exc}", file=sys.stderr)
        return 2
    rows, failed = [], False
    for name in sorted(rules):
        rule = rules[name] or {}
        required = rule.get("required", True)
        value = metrics.get(name)
        if value is None:
            status = "MISSING" if required else "skipped"
            failed |= required
            rows.append((name, "-", "", status))
            continue
        ok = True
        bounds = []
        if "min" in rule:
            bounds.append(f">= {rule['min']}")
            ok &= value >= float(rule["min"])
        if "max" in rule:
            bounds.append(f"<= {rule['max']}")
            ok &= value <= float(rule["max"])
        failed |= not ok
        rows.append((name, f"{value:.4g}", " and ".join(bounds), "pass" if ok else "FAIL"))
    if a.markdown:
        print("| Metric | Value | Threshold | Result |\n|---|---:|---|---|")
        print("\n".join(f"| {r[0]} | {r[1]} | {r[2]} | {r[3]} |" for r in rows))
    else:
        width = max([len(r[0]) for r in rows] + [6])
        print("\n".join(f"{r[0]:<{width}}  {r[1]:>10}  {r[2]:<20} {r[3]}" for r in rows))
    print("\nGate: FAILED" if failed else "\nGate: passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
