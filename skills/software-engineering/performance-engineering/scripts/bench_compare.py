#!/usr/bin/env python3
"""Compare two sets of benchmark samples: median and p95 change, and a Mann-Whitney U test.

Usage:
    python3 scripts/bench_compare.py BASELINE CANDIDATE [--column NAME] [--higher-is-better]
                                     [--max-regression PCT] [--alpha A] [--min-samples N] [--json]

Input: each file holds the samples of one build, measured the same way (same machine, same
load, same warm-up). Either one number per line, or CSV with a header row and --column NAME.
Blank lines and lines starting with '#' are ignored. Samples are one value per repetition
(for example milliseconds per operation of one benchmark run), not a pre-aggregated mean.

Statistics (no randomness; samples are sorted, so input order does not matter):
  median, p95       nearest-rank percentile: the value at position ceil(q x n) in sorted order
  change            (candidate - baseline) / baseline for the median and for p95
  Mann-Whitney U    rank all n1 + n2 = N samples together, tied values get the mean of their ranks
                    (midranks); R1 = sum of the baseline ranks
                    U1 = R1 - n1 (n1 + 1) / 2,   U2 = n1 n2 - U1
                    mean     mu = n1 n2 / 2
                    sigma    = sqrt( n1 n2 / (N (N - 1)) x [ (N^3 - N) / 12 - sum_k (t_k^3 - t_k) / 12 ] )
                             where t_k is the size of the k-th group of tied values (tie correction)
                    z        = (|U1 - mu| - 0.5) / sigma   (0.5 = continuity correction, floored at 0)
                    p        = erfc(z / sqrt(2))           two-sided, normal approximation
  P(cand > base)    U2 / (n1 n2): the chance that a random candidate sample exceeds a random baseline
                    sample, counting ties as one half (probability of superiority)

The normal approximation is reasonable from about 20 samples per side; with fewer the tool
refuses (exit 2) unless --min-samples is lowered (never below 5), and then it warns.

Verdict:
  regression = the change in the bad direction (higher for time, lower with --higher-is-better).
  FAIL regression   median regression > --max-regression percent (default 5) AND p < --alpha (default 0.05)
  WARN possible     median regression > --max-regression but p >= alpha: not proven; collect more samples
  WARN small-sample fewer than 20 samples on a side (only when --min-samples was lowered)
  PASS otherwise; the summary says whether the change is a significant improvement, a significant
  change within the threshold, or no significant change.
Defaults (5%, 0.05) are common starting policies, not standards; set them per benchmark.
Exit codes: 0 pass, 1 significant regression beyond the threshold, 2 invalid input.
Deterministic: standard library only; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from pathlib import Path

TOOL = "bench-compare"
RECOMMENDED_SAMPLES = 20
ABSOLUTE_MIN_SAMPLES = 5


class InputProblem(Exception):
    pass


def read_samples(path: Path, column: str | None) -> list[float]:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    numbered = [(no, ln) for no, ln in enumerate(text.splitlines(), 1)
                if ln.strip() and not ln.lstrip().startswith("#")]
    if not numbered:
        raise InputProblem(f"{path} has no samples")
    values: list[float] = []
    if column is not None:
        header = next(csv.reader([numbered[0][1]]))
        if column not in header:
            raise InputProblem(f"{path} has no column '{column}' (columns: {', '.join(header)})")
        index = header.index(column)
        rows = []
        for no, ln in numbered[1:]:
            cells = next(csv.reader([ln]))
            if index >= len(cells):
                raise InputProblem(f"{path}: line {no}: no value in column '{column}'")
            rows.append((no, cells[index]))
        if not rows:
            raise InputProblem(f"{path} has a header but no samples")
    else:
        if "," in numbered[0][1]:
            raise InputProblem(f"{path} looks like CSV; pass --column NAME")
        rows = numbered
    for row_no, raw in rows:
        try:
            value = float(str(raw).strip())
        except ValueError as exc:
            raise InputProblem(f"{path}: line {row_no}: '{raw}' is not a number") from exc
        if not math.isfinite(value):
            raise InputProblem(f"{path}: line {row_no}: '{raw}' is not a finite number")
        values.append(value)
    return sorted(values)


def percentile(sorted_values: list[float], q: float) -> float:
    rank = max(1, math.ceil(q * len(sorted_values)))
    return sorted_values[rank - 1]


def median(sorted_values: list[float]) -> float:
    n = len(sorted_values)
    mid = n // 2
    return sorted_values[mid] if n % 2 else (sorted_values[mid - 1] + sorted_values[mid]) / 2


def mann_whitney(base: list[float], cand: list[float]) -> dict:
    n1, n2 = len(base), len(cand)
    n = n1 + n2
    pooled = sorted([(v, 0) for v in base] + [(v, 1) for v in cand])
    r1 = 0.0
    tie_term = 0.0
    i = 0
    while i < n:
        j = i
        while j + 1 < n and pooled[j + 1][0] == pooled[i][0]:
            j += 1
        size = j - i + 1
        midrank = (i + 1 + j + 1) / 2
        r1 += midrank * sum(1 for k in range(i, j + 1) if pooled[k][1] == 0)
        tie_term += size ** 3 - size
        i = j + 1
    u1 = r1 - n1 * (n1 + 1) / 2
    u2 = n1 * n2 - u1
    mu = n1 * n2 / 2
    variance = n1 * n2 / (n * (n - 1)) * ((n ** 3 - n) / 12 - tie_term / 12)
    if variance <= 0:
        z, p = 0.0, 1.0
    else:
        z = max(0.0, abs(u1 - mu) - 0.5) / math.sqrt(variance)
        p = math.erfc(z / math.sqrt(2))
    return {"u_baseline": u1, "u_candidate": u2, "mean_u": mu, "sigma_u": math.sqrt(max(variance, 0.0)),
            "z": z, "p_value": p, "p_candidate_greater": u2 / (n1 * n2)}


def change(base: float, cand: float) -> float | None:
    if base == 0:
        return None
    return (cand - base) / abs(base) * 100


def analyse(base: list[float], cand: list[float], args) -> dict:
    stats = mann_whitney(base, cand)
    b_med, c_med = median(base), median(cand)
    b_p95, c_p95 = percentile(base, 0.95), percentile(cand, 0.95)
    med_change = change(b_med, c_med)
    p95_change = change(b_p95, c_p95)
    sign = -1 if args.higher_is_better else 1
    regression = None if med_change is None else sign * med_change
    significant = stats["p_value"] < args.alpha
    findings = []
    if min(len(base), len(cand)) < RECOMMENDED_SAMPLES:
        findings.append({"severity": "WARN", "rule": "small-sample",
                         "message": f"{min(len(base), len(cand))} samples on the smaller side; the normal approximation "
                                    f"is rough below {RECOMMENDED_SAMPLES}"})
    if regression is None:
        raise InputProblem("the baseline median is 0; a relative change is undefined")
    if regression > args.max_regression and significant:
        findings.append({"severity": "FAIL", "rule": "regression",
                         "message": f"median is {regression:.2f}% worse (limit {args.max_regression:g}%) and the "
                                    f"difference is significant (p = {stats['p_value']:.4g} < {args.alpha:g})"})
        summary = "significant regression"
    elif regression > args.max_regression:
        findings.append({"severity": "WARN", "rule": "possible-regression",
                         "message": f"median is {regression:.2f}% worse (limit {args.max_regression:g}%) but not "
                                    f"significant (p = {stats['p_value']:.4g} >= {args.alpha:g}); collect more samples"})
        summary = "possible regression, not significant"
    elif significant and regression < 0:
        summary = "significant improvement"
    elif significant:
        summary = "significant change within the threshold"
    else:
        summary = "no significant change"
    ok = not any(f["severity"] == "FAIL" for f in findings)
    return {
        "schema_version": 1, "tool": TOOL, "ok": ok, "summary": summary,
        "direction": "higher-is-better" if args.higher_is_better else "lower-is-better",
        "max_regression_pct": args.max_regression, "alpha": args.alpha,
        "baseline": {"n": len(base), "median": b_med, "p95": b_p95, "mean": sum(base) / len(base)},
        "candidate": {"n": len(cand), "median": c_med, "p95": c_p95, "mean": sum(cand) / len(cand)},
        "median_change_pct": None if med_change is None else round(med_change, 4),
        "p95_change_pct": None if p95_change is None else round(p95_change, 4),
        "mann_whitney": {k: float(f"{v:.6g}") for k, v in stats.items()},
        "findings": findings,
    }


def num(value: float) -> str:
    return f"{value:.1f}" if abs(value) >= 1000 else f"{value:.4g}"


def render(report: dict) -> str:
    verdict = "PASS" if report["ok"] else "FAIL"
    b, c, mw = report["baseline"], report["candidate"], report["mann_whitney"]
    p95 = "n/a" if report["p95_change_pct"] is None else f"{report['p95_change_pct']:+.2f}%"
    lines = [f"{verdict}: {report['summary']}: median {report['median_change_pct']:+.2f}%, p95 {p95} "
             f"(p = {mw['p_value']:.4g}, {report['direction']})",
             "            n      median         p95        mean",
             f"baseline  {b['n']:>3}  {num(b['median']):>10}  {num(b['p95']):>10}  {num(b['mean']):>10}",
             f"candidate {c['n']:>3}  {num(c['median']):>10}  {num(c['p95']):>10}  {num(c['mean']):>10}",
             f"Mann-Whitney: U = {mw['u_baseline']:g} (mean {mw['mean_u']:g}, sigma {mw['sigma_u']:.4g}), "
             f"z = {mw['z']:.3f}, p = {mw['p_value']:.4g}, P(candidate > baseline) = {mw['p_candidate_greater']:.3f}"]
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("baseline", type=Path, help="samples of the current build")
    parser.add_argument("candidate", type=Path, help="samples of the new build")
    parser.add_argument("--column", help="CSV column holding the samples")
    parser.add_argument("--higher-is-better", action="store_true", help="for throughput-like metrics")
    parser.add_argument("--max-regression", type=float, default=5.0, help="allowed median regression in percent (default 5)")
    parser.add_argument("--alpha", type=float, default=0.05, help="significance level (default 0.05)")
    parser.add_argument("--min-samples", type=int, default=RECOMMENDED_SAMPLES,
                        help=f"refuse fewer samples per side (default {RECOMMENDED_SAMPLES}, at least {ABSOLUTE_MIN_SAMPLES})")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.min_samples < ABSOLUTE_MIN_SAMPLES:
            raise InputProblem(f"--min-samples must be at least {ABSOLUTE_MIN_SAMPLES}")
        if not 0 < args.alpha < 1:
            raise InputProblem("--alpha must be between 0 and 1")
        if args.max_regression < 0:
            raise InputProblem("--max-regression must be >= 0")
        base = read_samples(args.baseline, args.column)
        cand = read_samples(args.candidate, args.column)
        for label, values in (("baseline", base), ("candidate", cand)):
            if len(values) < args.min_samples:
                raise InputProblem(f"{label} has {len(values)} samples; need at least {args.min_samples} "
                                   f"for the normal approximation (rerun the benchmark more times)")
        report = analyse(base, cand, args)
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
