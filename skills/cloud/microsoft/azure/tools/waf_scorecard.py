#!/usr/bin/env python3
"""Score a workload against a Well-Architected checklist, pillar by pillar.

Usage:
    python3 skills/cloud/microsoft/azure/tools/waf_scorecard.py answers.yaml            # text report
    python3 skills/cloud/microsoft/azure/tools/waf_scorecard.py answers.yaml --markdown # Markdown report
    python3 skills/cloud/microsoft/azure/tools/waf_scorecard.py answers.yaml --min 70   # exit 1 if any pillar < 70

Input: YAML with a `pillars` map. Each pillar holds a list of checks:
    pillars:
      Reliability:
        - id: RE-01
          check: Critical flows and their targets are written down
          status: yes        # yes | partial | no | n/a
          weight: 2          # optional, default 1
          note: optional evidence or follow-up

Scoring: yes = 1, partial = 0.5, no = 0, n/a is left out. A pillar's score is the weighted
share of points, 0-100. Gaps are listed with the highest weight first.

This is a structured self-review, not Microsoft's official assessment. The official
Azure Well-Architected Review lives on Microsoft Learn. Start from waf-checklist.sample.yaml
next to this script. Requires PyYAML; no network; same input gives the same output.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

POINTS = {"yes": 1.0, "partial": 0.5, "no": 0.0}


def score(pillars: dict) -> list[dict]:
    results = []
    for pillar, checks in pillars.items():
        earned = possible = 0.0
        gaps = []
        for c in checks or []:
            raw = c.get("status", "")
            # YAML 1.1 reads bare yes/no as booleans; accept both spellings.
            status = {True: "yes", False: "no"}.get(raw, str(raw).strip().lower()) if isinstance(raw, bool) else str(raw).strip().lower()
            if status in {"n/a", "na", "none"}:
                continue
            if status not in POINTS:
                raise SystemExit(f"{pillar} / {c.get('id', c.get('check'))}: status must be yes, partial, no or n/a")
            weight = float(c.get("weight", 1))
            earned += POINTS[status] * weight
            possible += weight
            if status != "yes":
                gaps.append((weight, c.get("id", ""), c.get("check", ""), status, c.get("note", "")))
        pct = round(100 * earned / possible, 1) if possible else None
        gaps.sort(key=lambda g: (-g[0], g[1]))
        results.append({"pillar": pillar, "score": pct, "gaps": gaps})
    return results


def render(results: list[dict], markdown: bool) -> str:
    lines = []
    if markdown:
        lines += ["| Pillar | Score | Open items |", "|---|---:|---:|"]
        lines += [f"| {r['pillar']} | {'n/a' if r['score'] is None else r['score']} | {len(r['gaps'])} |" for r in results]
        for r in results:
            if r["gaps"]:
                lines += ["", f"### {r['pillar']}", ""]
                lines += [f"- **{g[1]}** ({g[3]}, weight {g[0]:g}) {g[2]}" + (f": {g[4]}" if g[4] else "") for g in r["gaps"]]
    else:
        for r in results:
            s = "n/a" if r["score"] is None else f"{r['score']:5.1f}"
            lines.append(f"{r['pillar']:<26}{s}   open items: {len(r['gaps'])}")
            lines += [f"    [{g[3]:<7}] {g[1]} {g[2]}" for g in r["gaps"]]
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("answers", type=Path)
    p.add_argument("--markdown", action="store_true")
    p.add_argument("--min", type=float, default=None, help="fail (exit 1) if any scored pillar is below this")
    a = p.parse_args(argv)
    data = yaml.safe_load(a.answers.read_text(encoding="utf-8")) or {}
    results = score(data.get("pillars") or {})
    print(render(results, a.markdown))
    if a.min is not None and any(r["score"] is not None and r["score"] < a.min for r in results):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
