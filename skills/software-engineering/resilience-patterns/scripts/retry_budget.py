#!/usr/bin/env python3
"""Check a synchronous call chain for retry storms, orphaned work and blown deadlines.

Usage:
    python3 scripts/retry_budget.py CHAIN.yaml [--max-amplification N] [--json]

Input: a YAML (or JSON) file that describes one request path from the edge inward. Each hop is
the caller's client settings for calling the next service:

    name: checkout
    deadline_ms: 2000              # optional end-to-end budget for the user request
    hops:
      - service: web               # caller
        calls: orders              # callee; must equal the next hop's service
        timeout_ms: 1500           # per-attempt timeout the caller uses
        max_attempts: 1            # total attempts, first one included (1 = no retry)
      - service: orders
        calls: payments
        timeout_ms: 400
        max_attempts: 3
        backoff_ms: [50, 100]      # waits before attempts 2..n; or one number = base, doubled each time
        jitter: true
        idempotent: true           # is the called operation safe to repeat?
        retry_budget_ratio: 0.1    # optional client-wide cap on retries / requests
        propagates_deadline: false # does this hop's caller (orders) cut its downstream budget to the deadline it received?

What it computes (no estimates, only arithmetic on the file):
  * amplification A_k = n_1 x n_2 x ... x n_k: worst-case attempts that reach the k-th callee for
    one user request, because retries at different layers multiply.
  * worst-case time a caller spends on its call, C_i = n_i x T_i + sum(backoff_i).
  * orphaned work: a callee can keep working after its caller gave up when T_i < C_{i+1}, unless the
    callee propagates the deadline (propagates_deadline: true on the hop where the callee is the caller).

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL amplification   A_N > --max-amplification (default 3). Google's SRE book caps each request at
                       three attempts and warns that retries at several layers multiply.
  FAIL orphaned-work   T_i < C_{i+1} and the callee does not propagate the deadline.
  FAIL deadline        C_1 > deadline_ms.
  FAIL non-idempotent  max_attempts > 1 on an operation marked idempotent: false.
  WARN multi-layer     more than one hop retries (retry only at the layer above the one that fails).
  WARN attempts        max_attempts > 3 at one hop.
  WARN backoff         retries without backoff, or backoff without jitter.
  WARN idempotency     retries on an operation whose idempotency is not declared.
  WARN retry-budget    retries without a client-wide retry budget (ratio or token bucket).

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "retry-budget"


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
        raise InputProblem("the file must contain a mapping with a 'hops' list")
    return data


def positive_int(value, label: str, minimum: int = 1) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise InputProblem(f"{label} must be an integer >= {minimum}, got {value!r}")
    return value


def backoffs(hop: dict, attempts: int, label: str) -> list[int]:
    raw = hop.get("backoff_ms")
    if raw is None:
        return []
    if isinstance(raw, list):
        waits = [positive_int(v, f"{label}.backoff_ms[]", 0) for v in raw]
        if len(waits) != attempts - 1:
            raise InputProblem(f"{label}.backoff_ms lists {len(waits)} waits; {attempts} attempts need {attempts - 1}")
        return waits
    base = positive_int(raw, f"{label}.backoff_ms", 0)
    cap = hop.get("backoff_cap_ms")
    cap = positive_int(cap, f"{label}.backoff_cap_ms", 0) if cap is not None else None
    waits = [base * (2 ** k) for k in range(attempts - 1)]
    return [min(w, cap) for w in waits] if cap is not None else waits


def parse(data: dict) -> tuple[str, int | None, list[dict]]:
    name = str(data.get("name") or "call chain")
    deadline = data.get("deadline_ms")
    deadline = positive_int(deadline, "deadline_ms") if deadline is not None else None
    raw_hops = data.get("hops")
    if not isinstance(raw_hops, list) or not raw_hops:
        raise InputProblem("'hops' must be a non-empty list")
    hops = []
    for index, raw in enumerate(raw_hops, 1):
        label = f"hops[{index}]"
        if not isinstance(raw, dict):
            raise InputProblem(f"{label} must be a mapping")
        for key in ("service", "calls"):
            if not isinstance(raw.get(key), str) or not raw[key].strip():
                raise InputProblem(f"{label}.{key} must be a non-empty string")
        attempts = positive_int(raw.get("max_attempts", 1), f"{label}.max_attempts")
        hop = {
            "service": raw["service"],
            "calls": raw["calls"],
            "timeout_ms": positive_int(raw.get("timeout_ms"), f"{label}.timeout_ms"),
            "max_attempts": attempts,
            "backoff_ms": backoffs(raw, attempts, label),
            "jitter": raw.get("jitter"),
            "idempotent": raw.get("idempotent"),
            "retry_budget_ratio": raw.get("retry_budget_ratio"),
            "propagates_deadline": bool(raw.get("propagates_deadline", False)),
        }
        for key in ("jitter", "idempotent"):
            if hop[key] is not None and not isinstance(hop[key], bool):
                raise InputProblem(f"{label}.{key} must be true or false")
        ratio = hop["retry_budget_ratio"]
        if ratio is not None and (isinstance(ratio, bool) or not isinstance(ratio, (int, float)) or not 0 < ratio <= 1):
            raise InputProblem(f"{label}.retry_budget_ratio must be a number in (0, 1]")
        hops.append(hop)
    for index in range(len(hops) - 1):
        if hops[index]["calls"] != hops[index + 1]["service"]:
            raise InputProblem(
                f"hops[{index + 1}] calls '{hops[index]['calls']}' but hops[{index + 2}] starts at "
                f"'{hops[index + 1]['service']}'; list one continuous path"
            )
    return name, deadline, hops


def analyse(name: str, deadline: int | None, hops: list[dict], max_amp: int) -> dict:
    findings = []

    def add(severity: str, rule: str, hop: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "hop": hop, "message": message})

    # Worst-case time each caller spends on its call, innermost first.
    for hop in hops:
        hop["worst_case_ms"] = hop["max_attempts"] * hop["timeout_ms"] + sum(hop["backoff_ms"])

    amplification = 1
    for hop in hops:
        amplification *= hop["max_attempts"]
        hop["amplification"] = amplification

    for index, hop in enumerate(hops):
        edge = f"{hop['service']} -> {hop['calls']}"
        retries = hop["max_attempts"] > 1
        if retries and hop["idempotent"] is False:
            add("FAIL", "non-idempotent", edge,
                f"retries an operation marked idempotent: false ({hop['max_attempts']} attempts); "
                "make it idempotent with a request key or set max_attempts: 1")
        if retries and hop["idempotent"] is None:
            add("WARN", "idempotency", edge, "retries without declaring whether the operation is idempotent")
        if hop["max_attempts"] > 3:
            add("WARN", "attempts", edge, f"{hop['max_attempts']} attempts at one hop; three is a common per-request cap")
        if retries and not hop["backoff_ms"]:
            add("WARN", "backoff", edge, "retries immediately; add exponential backoff")
        elif retries and hop["jitter"] is not True:
            add("WARN", "backoff", edge, "backoff without jitter; synchronized retries arrive together")
        if retries and hop["retry_budget_ratio"] is None:
            add("WARN", "retry-budget", edge, "no client-wide retry budget; cap retries as a share of requests or with a token bucket")
        if index + 1 < len(hops):
            callee = hops[index + 1]
            if hop["timeout_ms"] < callee["worst_case_ms"] and not callee["propagates_deadline"]:
                add("FAIL", "orphaned-work", edge,
                    f"{hop['service']} gives up after {hop['timeout_ms']} ms per attempt, but {callee['service']} can spend "
                    f"{callee['worst_case_ms']} ms on {callee['calls']}; it keeps working after its caller left. "
                    f"Propagate the deadline, or cap the time {callee['service']} spends below {hop['timeout_ms']} ms")

    retrying = [f"{h['service']} -> {h['calls']}" for h in hops if h["max_attempts"] > 1]
    if len(retrying) > 1:
        add("WARN", "multi-layer", ", ".join(retrying),
            f"{len(retrying)} layers retry; retry only at the layer directly above the one that fails")
    if amplification > max_amp:
        add("FAIL", "amplification", f"{hops[-1]['service']} -> {hops[-1]['calls']}",
            f"one user request can reach {hops[-1]['calls']} {amplification} times (limit {max_amp})")
    edge_worst = hops[0]["worst_case_ms"]
    if deadline is not None and edge_worst > deadline:
        add("FAIL", "deadline", f"{hops[0]['service']} -> {hops[0]['calls']}",
            f"worst case {edge_worst} ms exceeds the {deadline} ms deadline")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["hop"]))
    ok = not any(f["severity"] == "FAIL" for f in findings)
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": ok,
        "chain": name,
        "deadline_ms": deadline,
        "max_amplification": max_amp,
        "amplification": amplification,
        "edge_worst_case_ms": edge_worst,
        "hops": [
            {k: hop[k] for k in ("service", "calls", "timeout_ms", "max_attempts", "backoff_ms",
                                 "worst_case_ms", "amplification", "propagates_deadline")}
            for hop in hops
        ],
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {report['chain']}: {fails} fail, {warns} warn"]
    deadline = f" (deadline {report['deadline_ms']} ms)" if report["deadline_ms"] else ""
    lines.append(f"amplification {report['amplification']}x (limit {report['max_amplification']}), "
                 f"edge worst case {report['edge_worst_case_ms']} ms{deadline}")
    lines.append("hop                          timeout  attempts  worst-case  reaches-callee")
    for hop in report["hops"]:
        edge = f"{hop['service']} -> {hop['calls']}"
        lines.append(f"{edge:<28} {hop['timeout_ms']:>6}ms  {hop['max_attempts']:>8}  {hop['worst_case_ms']:>8}ms  "
                     f"{hop['amplification']:>13}x")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['hop']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("chain", type=Path, help="YAML or JSON call chain")
    parser.add_argument("--max-amplification", type=int, default=3,
                        help="largest acceptable attempts per user request at the innermost callee (default 3)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.max_amplification < 1:
            raise InputProblem("--max-amplification must be at least 1")
        name, deadline, hops = parse(load(args.chain))
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    report = analyse(name, deadline, hops, args.max_amplification)
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
