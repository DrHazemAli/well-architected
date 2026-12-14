#!/usr/bin/env python3
"""Check a saga definition and its messaging declarations for unsafe step order and lost or duplicated messages.

Usage:
    python3 scripts/saga_check.py SAGA.yaml [--json]

Input: a YAML (or JSON) file:

    saga: place-order
    steps:                          # in execution order
      - name: create-order
        service: orders
        type: compensable           # compensable | pivot | retryable
        compensation: cancel-order  # required for compensable steps
        compensation_idempotent: true
      - name: charge-payment
        service: payments
        type: pivot                 # the point of no return
      - name: ship-order
        service: shipping
        type: retryable
        idempotent: true            # required for retryable steps
        idempotency_key: order_id   # what makes repeats safe
    messaging:                      # optional: one entry per service that publishes or consumes
      - service: orders
        publishes: [OrderCreated]
        outbox: {same_transaction: true}         # state change and outgoing message in one transaction
      - service: shipping
        consumes: [PaymentCaptured]
        inbox: {dedupe_key: message_id, same_transaction: true}
        dead_letter: {max_delivery_attempts: 10}

Step types follow Microsoft's Saga pattern (Azure Architecture Center): compensable transactions
"can be undone or compensated for"; a pivot transaction is "the point of no return"; retryable
transactions "follow the pivot transaction" and "are idempotent".

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL pivot-count             more than one step has type pivot.
  FAIL order                   a retryable step runs before the pivot, a compensable step runs after
                               the pivot, or (with no pivot) a compensable step follows a retryable one.
  FAIL missing-compensation    a compensable step names no compensation.
  FAIL compensation-not-idempotent   compensation_idempotent: false. Compensations can fail and be
                               repeated (Microsoft, Compensating Transaction pattern).
  FAIL retryable-not-idempotent      a retryable step is not declared idempotent: true.
  FAIL dual-write              a publisher has no outbox with same_transaction: true.
  FAIL no-dedupe               a consumer has no inbox.dedupe_key.
  FAIL inbox-not-transactional inbox.same_transaction is false: the dedupe marker and the state
                               change must commit together (Microsoft, Idempotent Consumer pattern).
  WARN no-pivot                no step is marked pivot; mark the point of no return explicitly.
  WARN pivot-compensation      a pivot names a compensation; if it can be compensated it is compensable.
  WARN compensation-idempotency-undeclared   a compensable step does not declare compensation_idempotent.
  WARN idempotency-key         a retryable step does not say which key makes repeats safe.
  WARN inbox-transaction-undeclared   inbox.same_transaction is not declared.
  WARN dead-letter             a consumer declares no dead_letter.max_delivery_attempts, so a
                               poison message can be redelivered forever or block the queue.
  WARN undeclared-service      messaging is declared but a step's service is missing from it.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "saga-check"
TYPES = ("compensable", "pivot", "retryable")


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
        raise InputProblem("the file must contain a mapping with a 'steps' list")
    return data


def opt_bool(raw: dict, key: str, label: str):
    value = raw.get(key)
    if value is not None and not isinstance(value, bool):
        raise InputProblem(f"{label}.{key} must be true or false")
    return value


def opt_str(raw: dict, key: str, label: str):
    value = raw.get(key)
    if value is not None and (not isinstance(value, str) or not value.strip()):
        raise InputProblem(f"{label}.{key} must be a non-empty string")
    return value


def parse_steps(data: dict) -> list[dict]:
    raw_steps = data.get("steps")
    if not isinstance(raw_steps, list) or not raw_steps:
        raise InputProblem("'steps' must be a non-empty list")
    steps, seen = [], set()
    for index, raw in enumerate(raw_steps, 1):
        label = f"steps[{index}]"
        if not isinstance(raw, dict):
            raise InputProblem(f"{label} must be a mapping")
        name = opt_str(raw, "name", label)
        if name is None:
            raise InputProblem(f"{label}.name is required")
        if name in seen:
            raise InputProblem(f"step name '{name}' is used twice")
        seen.add(name)
        kind = raw.get("type")
        if kind not in TYPES:
            raise InputProblem(f"{label}.type must be one of {', '.join(TYPES)}, got {kind!r}")
        steps.append({
            "index": index, "name": name, "type": kind,
            "service": opt_str(raw, "service", label),
            "compensation": opt_str(raw, "compensation", label),
            "compensation_idempotent": opt_bool(raw, "compensation_idempotent", label),
            "idempotent": opt_bool(raw, "idempotent", label),
            "idempotency_key": opt_str(raw, "idempotency_key", label),
        })
    return steps


def parse_messaging(data: dict) -> list[dict] | None:
    raw = data.get("messaging")
    if raw is None:
        return None
    if not isinstance(raw, list):
        raise InputProblem("'messaging' must be a list")
    entries, seen = [], set()
    for index, item in enumerate(raw, 1):
        label = f"messaging[{index}]"
        if not isinstance(item, dict):
            raise InputProblem(f"{label} must be a mapping")
        service = opt_str(item, "service", label)
        if service is None:
            raise InputProblem(f"{label}.service is required")
        if service in seen:
            raise InputProblem(f"messaging lists service '{service}' twice")
        seen.add(service)
        lists = {}
        for key in ("publishes", "consumes"):
            value = item.get(key, [])
            if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
                raise InputProblem(f"{label}.{key} must be a list of message names")
            lists[key] = sorted(value)
        if not lists["publishes"] and not lists["consumes"]:
            raise InputProblem(f"{label} must list publishes or consumes")
        outbox, inbox, dlq = (item.get(k) or {} for k in ("outbox", "inbox", "dead_letter"))
        for key, value in (("outbox", outbox), ("inbox", inbox), ("dead_letter", dlq)):
            if not isinstance(value, dict):
                raise InputProblem(f"{label}.{key} must be a mapping")
        attempts = dlq.get("max_delivery_attempts")
        if attempts is not None and (isinstance(attempts, bool) or not isinstance(attempts, int) or attempts < 1):
            raise InputProblem(f"{label}.dead_letter.max_delivery_attempts must be an integer >= 1")
        entries.append({
            "service": service, **lists,
            "outbox_same_transaction": opt_bool(outbox, "same_transaction", f"{label}.outbox"),
            "inbox_dedupe_key": opt_str(inbox, "dedupe_key", f"{label}.inbox"),
            "inbox_same_transaction": opt_bool(inbox, "same_transaction", f"{label}.inbox"),
            "max_delivery_attempts": attempts,
        })
    return entries


def analyse(name: str, steps: list[dict], messaging: list[dict] | None) -> dict:
    findings = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    pivots = [s for s in steps if s["type"] == "pivot"]
    if len(pivots) > 1:
        add("FAIL", "pivot-count", ", ".join(s["name"] for s in pivots),
            f"{len(pivots)} pivot steps; a saga has one point of no return")
    elif not pivots:
        add("WARN", "no-pivot", name, "no step is marked pivot; mark the point of no return explicitly")
    if len(pivots) == 1:
        pivot_index = pivots[0]["index"]
        for s in steps:
            if s["type"] == "retryable" and s["index"] < pivot_index:
                add("FAIL", "order", s["name"],
                    f"retryable step runs before the pivot '{pivots[0]['name']}'; steps before the pivot "
                    "must be compensable so a later failure can undo them")
            if s["type"] == "compensable" and s["index"] > pivot_index:
                add("FAIL", "order", s["name"],
                    f"compensable step runs after the pivot '{pivots[0]['name']}'; after the point of no "
                    "return the saga can only move forward, so steps must be retryable")
    elif not pivots:
        first_retry = next((s for s in steps if s["type"] == "retryable"), None)
        if first_retry:
            for s in steps:
                if s["type"] == "compensable" and s["index"] > first_retry["index"]:
                    add("FAIL", "order", s["name"],
                        f"compensable step follows retryable step '{first_retry['name']}'; "
                        "compensable steps must all come first")

    for s in steps:
        if s["type"] == "compensable":
            if s["compensation"] is None:
                add("FAIL", "missing-compensation", s["name"], "compensable step names no compensation")
            if s["compensation_idempotent"] is False:
                add("FAIL", "compensation-not-idempotent", s["name"],
                    f"compensation '{s['compensation']}' is not idempotent; a failed compensation is retried")
            elif s["compensation_idempotent"] is None:
                add("WARN", "compensation-idempotency-undeclared", s["name"],
                    "declare compensation_idempotent; compensations can fail and run again")
        if s["type"] == "pivot" and s["compensation"] is not None:
            add("WARN", "pivot-compensation", s["name"],
                "a pivot cannot be compensated; if this step can be undone, mark it compensable")
        if s["type"] == "retryable":
            if s["idempotent"] is not True:
                add("FAIL", "retryable-not-idempotent", s["name"],
                    "retryable step is not declared idempotent: true; retries could repeat its effect")
            elif s["idempotency_key"] is None:
                add("WARN", "idempotency-key", s["name"], "name the idempotency_key that makes repeats safe")

    if messaging is not None:
        for m in messaging:
            if m["publishes"] and m["outbox_same_transaction"] is not True:
                add("FAIL", "dual-write", m["service"],
                    f"publishes {', '.join(m['publishes'])} without an outbox written in the same transaction "
                    "as the state change; a crash between the two loses or invents a message")
            if m["consumes"]:
                if m["inbox_dedupe_key"] is None:
                    add("FAIL", "no-dedupe", m["service"],
                        f"consumes {', '.join(m['consumes'])} without inbox.dedupe_key; at-least-once "
                        "delivery will apply duplicates")
                elif m["inbox_same_transaction"] is False:
                    add("FAIL", "inbox-not-transactional", m["service"],
                        "the dedupe marker and the state change commit separately; a crash between them "
                        "either loses the message or applies it twice")
                elif m["inbox_same_transaction"] is None:
                    add("WARN", "inbox-transaction-undeclared", m["service"],
                        "declare inbox.same_transaction: the dedupe marker must commit with the state change")
                if m["max_delivery_attempts"] is None:
                    add("WARN", "dead-letter", m["service"],
                        "no dead_letter.max_delivery_attempts; a poison message is redelivered without limit")
        declared = {m["service"] for m in messaging}
        for service in sorted({s["service"] for s in steps if s["service"]} - declared):
            add("WARN", "undeclared-service", service, "a saga step runs here but messaging does not describe it")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["where"]))
    return {
        "schema_version": 1, "tool": TOOL,
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "saga": name,
        "steps": [{k: s[k] for k in ("index", "name", "type", "service", "compensation", "idempotent")} for s in steps],
        "pivot": pivots[0]["name"] if len(pivots) == 1 else None,
        "messaging_checked": messaging is not None,
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {report['saga']}: {fails} fail, {warns} warn"]
    pivot = report["pivot"] or "none"
    lines.append(f"{len(report['steps'])} steps, pivot: {pivot}, messaging "
                 f"{'checked' if report['messaging_checked'] else 'not declared'}")
    for s in report["steps"]:
        extra = f" (compensation: {s['compensation']})" if s["compensation"] else ""
        service = f" @{s['service']}" if s["service"] else ""
        lines.append(f"  {s['index']:>2}. {s['type']:<11} {s['name']}{service}{extra}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("saga", type=Path, help="YAML or JSON saga definition")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        data = load(args.saga)
        name = str(data.get("saga") or "saga")
        report = analyse(name, parse_steps(data), parse_messaging(data))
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
