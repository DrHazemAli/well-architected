#!/usr/bin/env python3
"""Check a JSONL trace of bounded clock intervals, states, commit-waits and HLC causality.

Usage:
    python3 scripts/clock_trace.py TRACE.jsonl [--max-width-ns N] [--max-sync-age-ms N] [--json]

Each non-empty JSON line is an event:

    {"event_id": "e1", "state": "synchronized", "interval": [100, 140]}
    {"event_id": "e2", "state": "synchronized", "interval": [120, 160],
     "commit_ts": 150, "visible_after": true, "earliest_at_visibility": 151}
    {"event_id": "e3", "state": "synchronized", "interval": [200, 240],
     "before": [230, 260]}
    {"event_id": "e4", "state": "synchronized", "hlc": {"physical": 10, "logical": 1},
     "after_event": "e1"}

Rules:
  * interval is [earliest, latest]; earliest > latest fails invalid-interval.
  * unknown/disrupted/unsynchronized states cannot support commit or ordering claims.
  * Optional --max-width-ns and --max-sync-age-ms reject stale intervals.
  * A commit with commit_ts needs visible_after true and earliest_at_visibility > commit_ts.
  * An ordering claim before=[earliest_b, latest_b] needs latest < earliest_b; overlapping
    bounded intervals do not prove order.
  * HLC causality requires the event HLC to be lexicographically greater than after_event's HLC.

Exit 0 pass, 1 findings, 2 invalid input. Deterministic: standard library only; no clock,
network, randomness or code execution.
"""
from __future__ import annotations

import argparse
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from clock_common import (
    STATES, InputProblem, allowed_keys, as_mapping, as_number, as_string, fmt_num, load_jsonl,
    print_report,
)

TOOL = "clock-trace"
EVENT_KEYS = {
    "event_id", "state", "interval", "hlc", "sync_age_ms", "commit_ts",
    "earliest_at_visibility", "visible_after", "before", "after_event", "claims_order",
}
INTERVAL_STATES = {"unknown", "disrupted", "unsynchronized"}


def parse_interval(value: Any, where: str) -> list[Decimal]:
    if not isinstance(value, list) or len(value) != 2:
        raise InputProblem(f"{where} must be a two-number list [earliest, latest]")
    return [as_number(value[0], f"{where}[0]"), as_number(value[1], f"{where}[1]")]


def parse_trace(raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, item in enumerate(raw):
        where = f"line {index + 1}"
        event = as_mapping(item, where)
        allowed_keys(event, EVENT_KEYS, where)
        event_id = as_string(event.get("event_id"), f"{where}.event_id")
        if event_id in seen:
            raise InputProblem(f"{where}.event_id duplicates {event_id}")
        seen.add(event_id)
        state = as_string(event.get("state"), f"{where}.state")
        if state not in STATES:
            raise InputProblem(f"{where}.state must be one of {sorted(STATES)}")
        parsed: dict[str, Any] = {"event_id": event_id, "state": state}
        if "interval" in event:
            parsed["interval"] = parse_interval(event["interval"], f"{where}.interval")
        if "before" in event:
            parsed["before"] = parse_interval(event["before"], f"{where}.before")
        if "sync_age_ms" in event:
            parsed["sync_age_ms"] = as_number(event["sync_age_ms"], f"{where}.sync_age_ms")
        if "commit_ts" in event:
            parsed["commit_ts"] = as_number(event["commit_ts"], f"{where}.commit_ts")
        if "earliest_at_visibility" in event:
            parsed["earliest_at_visibility"] = as_number(
                event["earliest_at_visibility"], f"{where}.earliest_at_visibility",
            )
        if "visible_after" in event:
            value = event["visible_after"]
            if not isinstance(value, bool):
                raise InputProblem(f"{where}.visible_after must be true or false")
            parsed["visible_after"] = value
        if "claims_order" in event:
            value = event["claims_order"]
            if not isinstance(value, bool):
                raise InputProblem(f"{where}.claims_order must be true or false")
            parsed["claims_order"] = value
        if "after_event" in event:
            parsed["after_event"] = as_string(event["after_event"], f"{where}.after_event")
        if "hlc" in event:
            hlc = as_mapping(event["hlc"], f"{where}.hlc")
            allowed_keys(hlc, {"physical", "logical"}, f"{where}.hlc")
            physical = as_number(hlc.get("physical"), f"{where}.hlc.physical")
            logical = as_number(hlc.get("logical"), f"{where}.hlc.logical")
            if logical != int(logical) or logical < 0:
                raise InputProblem(f"{where}.hlc.logical must be a non-negative integer")
            parsed["hlc"] = (physical, int(logical))
        events.append(parsed)
    return events


def evaluate(
    events: list[dict[str, Any]], max_width: Decimal | None, max_sync_age: Decimal | None,
) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    hlc_by_event: dict[str, tuple[Decimal, int]] = {}

    def add(rule: str, locator: str, message: str) -> None:
        findings.append({"rule": rule, "locator": locator, "severity": "FAIL", "message": message})

    for event in events:
        event_id = event["event_id"]
        loc = f"event:{event_id}"
        state = event["state"]
        interval = event.get("interval")
        if interval is not None:
            earliest, latest = interval
            if earliest > latest:
                add("invalid-interval", f"{loc}.interval",
                    f"earliest {fmt_num(earliest)} is after latest {fmt_num(latest)}")
            if max_width is not None and latest - earliest > max_width:
                add("stale-interval", f"{loc}.interval",
                    f"interval width {fmt_num(latest - earliest)} ns exceeds max {fmt_num(max_width)} ns")
        if max_sync_age is not None and "sync_age_ms" in event and event["sync_age_ms"] > max_sync_age:
            add("stale-interval", f"{loc}.sync_age_ms",
                f"sync age {fmt_num(event['sync_age_ms'])} ms exceeds max {fmt_num(max_sync_age)} ms")
        claim = event.get("commit_ts") is not None or event.get("before") is not None or event.get("claims_order") is True
        if state in INTERVAL_STATES and claim:
            add("fail-closed-clock", f"{loc}.state",
                f"state {state} cannot support a commit or ordering claim")
        if event.get("commit_ts") is not None:
            commit_ts = event["commit_ts"]
            visible = event.get("visible_after") is True
            earliest = event.get("earliest_at_visibility")
            if not visible or earliest is None or earliest <= commit_ts:
                detail = (
                    f"visible_after={event.get('visible_after')}, "
                    f"earliest_at_visibility={fmt_num(earliest) if earliest is not None else 'missing'}, "
                    f"commit_ts={fmt_num(commit_ts)}"
                )
                add("commit-wait-violation", f"{loc}.commit_ts",
                    "commit became visible before earliest > commit_ts (" + detail + ")")
        if event.get("before") is not None:
            before_earliest = event["before"][0]
            if interval is not None and interval[1] >= before_earliest:
                add("interval-order-uncertain", f"{loc}.before",
                    f"latest {fmt_num(interval[1])} >= other earliest {fmt_num(before_earliest)}; "
                    "overlapping intervals do not prove order")
        if "hlc" in event:
            current = event["hlc"]
            if "after_event" in event:
                predecessor = hlc_by_event.get(event["after_event"])
                if predecessor is None:
                    raise InputProblem(
                        f"{loc}.after_event references a missing or future HLC event: {event['after_event']}"
                    )
                if current <= predecessor:
                    add("hlc-causality", f"{loc}.hlc",
                        f"HLC {current} is not greater than predecessor {predecessor} "
                        f"from {event['after_event']}")
            hlc_by_event[event_id] = current
    return findings


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a bounded-clock event trace.")
    parser.add_argument("trace", help="JSONL trace file")
    parser.add_argument("--max-width-ns", default=None, help="Maximum interval width in nanoseconds")
    parser.add_argument("--max-sync-age-ms", default=None, help="Maximum sync age in milliseconds")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)
    try:
        def limit(raw: str | None, flag: str) -> Decimal | None:
            if raw is None:
                return None
            try:
                value = Decimal(raw)
            except InvalidOperation as exc:
                raise InputProblem(f"{flag} must be a finite positive number") from exc
            if not value.is_finite() or value <= 0:
                raise InputProblem(f"{flag} must be a finite positive number")
            return value

        max_width = limit(args.max_width_ns, "--max-width-ns")
        max_sync_age = limit(args.max_sync_age_ms, "--max-sync-age-ms")
        events = parse_trace(load_jsonl(Path(args.trace)))
        findings = evaluate(events, max_width, max_sync_age)
    except InputProblem as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    return print_report(
        TOOL,
        f"{len(events)} events, {len(findings)} fail, 0 warn",
        findings,
        [],
        {"events": len(events), "path": args.trace},
        args.json,
    )


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
