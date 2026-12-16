#!/usr/bin/env python3
"""Check arithmetic and declared invariants for a massive durable realtime data plane.

Usage:
    python3 scripts/dataplane_budget.py PLAN.yaml [--json]

Input is a YAML or JSON manifest with workload, group_commit, network, retention, ordering,
backpressure, fanout and durability sections (see assets/examples/dataplane-valid.yaml).

Rules:
  * Per-shard group-commit batch records/bytes cover the flush window; optional
    max_flushes_per_s must cover aggregate required flushes/s.
  * CPU budget: cores * 1e9 / events_per_s must meet required_ns_per_event when declared.
  * Wire bandwidth: (payload + frame overhead) * events_per_s * 8 / 1e9 must fit
    payload_link_gbps; egress fan-out (clients * wire) must fit egress_link_gbps.
  * Retention bytes per shard must fit storage_bytes_per_shard.
  * A total-order claim cannot use cross_shard none or unbounded_wall_clock. Bounded
    uncertainty commit-wait for latest equals width ms; midpoint requires width / 2 ms.
  * Backpressure must be bounded, low < high <= capacity, max_inflight >= high and durable
    traffic must not use drop.
  * A zero_gap claim needs snapshot_cursor_replay, durable cursor, snapshot and
    replay_retention_s >= max_client_disconnect_s.
  * Quorum claims cannot use Kafka ISR semantics; write_ack must be a majority; non-best-effort
    claims need local durable flush and a real ack semantics.

Exit 0 pass, 1 findings, 2 invalid input. Deterministic: standard library plus PyYAML;
no runtime load, hardware, clock or network measurements.
"""
from __future__ import annotations

import argparse
import sys
from decimal import Decimal, ROUND_CEILING
from pathlib import Path
from typing import Any

from rt_common import (
    InputProblem, allowed, as_bool, as_int, as_mapping, as_number, as_string, fmt, load_yaml, report,
)

TOOL = "dataplane-budget"
TOP_KEYS = {
    "schema_version", "name", "workload", "group_commit", "network", "retention", "ordering",
    "backpressure", "fanout", "durability",
}
CROSS_SHARD = {"none", "bounded_uncertainty", "unbounded_wall_clock"}
TIMESTAMPS = {"latest", "midpoint"}
POLICIES = {"bounded", "unbounded"}
REJECT_POLICIES = {"resync", "reject", "backpressure", "drop"}
JOIN_STRATEGIES = {"snapshot_cursor_replay", "live_only", "snapshot_only", "none"}
CLAIMS = {"best_effort", "durable", "no_loss", "quorum"}
ACKS = {"none", "local_fsync", "majority", "isr_all"}


def parse(raw: Any) -> dict[str, Any]:
    root = as_mapping(raw, "manifest")
    allowed(root, TOP_KEYS, "manifest")
    if root.get("schema_version") != 1:
        raise InputProblem("schema_version must be 1")
    name = as_string(root.get("name"), "name")

    w = as_mapping(root.get("workload"), "workload")
    allowed(w, {"events_per_s", "payload_bytes", "shards", "cores", "record_overhead_bytes",
                "required_ns_per_event"}, "workload")
    workload = {
        "events_per_s": as_number(w.get("events_per_s"), "workload.events_per_s", positive=True),
        "payload_bytes": as_int(w.get("payload_bytes"), "workload.payload_bytes", minimum=1),
        "shards": as_int(w.get("shards"), "workload.shards", minimum=1),
        "cores": as_int(w.get("cores"), "workload.cores", minimum=1),
        "record_overhead_bytes": as_int(w.get("record_overhead_bytes"), "workload.record_overhead_bytes"),
        "required_ns_per_event": (
            as_number(w["required_ns_per_event"], "workload.required_ns_per_event", positive=True)
            if "required_ns_per_event" in w else None
        ),
    }

    g = as_mapping(root.get("group_commit"), "group_commit")
    allowed(g, {"flush_latency_ms", "max_batch_records", "max_batch_bytes", "max_flushes_per_s"}, "group_commit")
    group = {
        "flush_latency_ms": as_number(g.get("flush_latency_ms"), "group_commit.flush_latency_ms", positive=True),
        "max_batch_records": as_int(g.get("max_batch_records"), "group_commit.max_batch_records", minimum=1),
        "max_batch_bytes": as_int(g.get("max_batch_bytes"), "group_commit.max_batch_bytes", minimum=1),
        "max_flushes_per_s": (
            as_number(g["max_flushes_per_s"], "group_commit.max_flushes_per_s", positive=True)
            if "max_flushes_per_s" in g else None
        ),
    }

    n = as_mapping(root.get("network"), "network")
    allowed(n, {"frame_overhead_bytes", "payload_link_gbps", "egress_link_gbps"}, "network")
    network = {
        "frame_overhead_bytes": as_number(n.get("frame_overhead_bytes"), "network.frame_overhead_bytes"),
        "payload_link_gbps": as_number(n.get("payload_link_gbps"), "network.payload_link_gbps", positive=True),
        "egress_link_gbps": as_number(n.get("egress_link_gbps"), "network.egress_link_gbps", positive=True),
    }

    r = as_mapping(root.get("retention"), "retention")
    allowed(r, {"retention_s", "storage_bytes_per_shard"}, "retention")
    retention = {
        "retention_s": as_number(r.get("retention_s"), "retention.retention_s", positive=True),
        "storage_bytes_per_shard": as_number(
            r.get("storage_bytes_per_shard"), "retention.storage_bytes_per_shard", positive=True,
        ),
    }

    o = as_mapping(root.get("ordering"), "ordering")
    allowed(o, {"cross_shard", "clock_interval_width_ms", "commit_timestamp", "commit_wait_ms",
                "claims_total_order"}, "ordering")
    cross = as_string(o.get("cross_shard"), "ordering.cross_shard")
    if cross not in CROSS_SHARD:
        raise InputProblem(f"ordering.cross_shard must be one of {sorted(CROSS_SHARD)}")
    timestamp = as_string(o.get("commit_timestamp"), "ordering.commit_timestamp")
    if timestamp not in TIMESTAMPS:
        raise InputProblem(f"ordering.commit_timestamp must be one of {sorted(TIMESTAMPS)}")
    ordering = {
        "cross_shard": cross,
        "clock_interval_width_ms": as_number(
            o.get("clock_interval_width_ms"), "ordering.clock_interval_width_ms",
        ),
        "commit_timestamp": timestamp,
        "commit_wait_ms": as_number(o.get("commit_wait_ms"), "ordering.commit_wait_ms"),
        "claims_total_order": as_bool(o.get("claims_total_order"), "ordering.claims_total_order"),
    }

    b = as_mapping(root.get("backpressure"), "backpressure")
    allowed(b, {"policy", "queue_capacity_records", "high_watermark_records",
                "low_watermark_records", "max_inflight_records", "reject_policy"}, "backpressure")
    policy = as_string(b.get("policy"), "backpressure.policy")
    if policy not in POLICIES:
        raise InputProblem(f"backpressure.policy must be one of {sorted(POLICIES)}")
    reject = as_string(b.get("reject_policy"), "backpressure.reject_policy")
    if reject not in REJECT_POLICIES:
        raise InputProblem(f"backpressure.reject_policy must be one of {sorted(REJECT_POLICIES)}")
    backpressure = {
        "policy": policy,
        "queue_capacity_records": as_int(b.get("queue_capacity_records"), "backpressure.queue_capacity_records", minimum=1),
        "high_watermark_records": as_int(b.get("high_watermark_records"), "backpressure.high_watermark_records", minimum=1),
        "low_watermark_records": as_int(b.get("low_watermark_records"), "backpressure.low_watermark_records"),
        "max_inflight_records": as_int(b.get("max_inflight_records"), "backpressure.max_inflight_records", minimum=1),
        "reject_policy": reject,
    }

    f = as_mapping(root.get("fanout"), "fanout")
    allowed(f, {"clients", "zero_gap", "join_strategy", "durable_cursor", "snapshot",
                "replay_retention_s", "max_client_disconnect_s"}, "fanout")
    strategy = as_string(f.get("join_strategy"), "fanout.join_strategy")
    if strategy not in JOIN_STRATEGIES:
        raise InputProblem(f"fanout.join_strategy must be one of {sorted(JOIN_STRATEGIES)}")
    fanout = {
        "clients": as_int(f.get("clients"), "fanout.clients", minimum=1),
        "zero_gap": as_bool(f.get("zero_gap"), "fanout.zero_gap"),
        "join_strategy": strategy,
        "durable_cursor": as_bool(f.get("durable_cursor"), "fanout.durable_cursor"),
        "snapshot": as_bool(f.get("snapshot"), "fanout.snapshot"),
        "replay_retention_s": as_number(f.get("replay_retention_s"), "fanout.replay_retention_s"),
        "max_client_disconnect_s": as_number(
            f.get("max_client_disconnect_s"), "fanout.max_client_disconnect_s",
        ),
    }

    d = as_mapping(root.get("durability"), "durability")
    allowed(d, {"claim", "ack_semantics", "replicas", "write_ack", "local_flush"}, "durability")
    claim = as_string(d.get("claim"), "durability.claim")
    if claim not in CLAIMS:
        raise InputProblem(f"durability.claim must be one of {sorted(CLAIMS)}")
    ack = as_string(d.get("ack_semantics"), "durability.ack_semantics")
    if ack not in ACKS:
        raise InputProblem(f"durability.ack_semantics must be one of {sorted(ACKS)}")
    replicas = as_int(d.get("replicas"), "durability.replicas", minimum=1)
    write_ack = as_int(d.get("write_ack"), "durability.write_ack", minimum=1)
    if write_ack > replicas:
        raise InputProblem("durability.write_ack cannot exceed durability.replicas")
    durability = {
        "claim": claim,
        "ack_semantics": ack,
        "replicas": replicas,
        "write_ack": write_ack,
        "local_flush": as_bool(d.get("local_flush"), "durability.local_flush"),
    }
    return {
        "name": name, "workload": workload, "group": group, "network": network,
        "retention": retention, "ordering": ordering, "backpressure": backpressure,
        "fanout": fanout, "durability": durability,
    }


def evaluate(plan: dict[str, Any]) -> tuple[list[dict[str, str]], dict[str, str]]:
    findings: list[dict[str, str]] = []
    w = plan["workload"]
    g = plan["group"]
    n = plan["network"]
    retention = plan["retention"]
    o = plan["ordering"]
    b = plan["backpressure"]
    f = plan["fanout"]
    d = plan["durability"]

    def add(rule: str, locator: str, message: str) -> None:
        findings.append({"rule": rule, "locator": locator, "severity": "FAIL", "message": message})

    per_shard = w["events_per_s"] / Decimal(w["shards"])
    required_records = int(
        (per_shard * g["flush_latency_ms"] / Decimal(1000)).to_integral_value(rounding=ROUND_CEILING)
    )
    record_bytes = Decimal(w["payload_bytes"] + w["record_overhead_bytes"])
    required_bytes = Decimal(required_records) * record_bytes
    if g["max_batch_records"] < required_records:
        add("group-commit-batch", "group_commit.max_batch_records",
            f"max_batch_records {g['max_batch_records']} < required {required_records}")
    if Decimal(g["max_batch_bytes"]) < required_bytes:
        add("group-commit-batch", "group_commit.max_batch_bytes",
            f"max_batch_bytes {g['max_batch_bytes']} < required {fmt(required_bytes)} bytes")
    if g["max_flushes_per_s"] is not None:
        required_flushes = Decimal(w["shards"]) * Decimal(1000) / g["flush_latency_ms"]
        if required_flushes > g["max_flushes_per_s"]:
            add("flush-capacity-exceeded", "group_commit.max_flushes_per_s",
                f"required {fmt(required_flushes)} flushes/s > declared {fmt(g['max_flushes_per_s'])}")

    available_ns = Decimal(w["cores"]) * Decimal(1_000_000_000) / w["events_per_s"]
    if w["required_ns_per_event"] is not None and w["required_ns_per_event"] > available_ns:
        add("cpu-budget", "workload.required_ns_per_event",
            f"required {fmt(w['required_ns_per_event'])} ns/event > available {fmt(available_ns)} ns/event")

    wire_gbps = (Decimal(w["payload_bytes"]) + n["frame_overhead_bytes"]) * w["events_per_s"] * Decimal(8) / Decimal(1_000_000_000)
    if wire_gbps > n["payload_link_gbps"]:
        add("wire-bandwidth", "network.payload_link_gbps",
            f"wire rate {fmt(wire_gbps)} Gbps > payload_link_gbps {fmt(n['payload_link_gbps'])}")
    egress_gbps = wire_gbps * Decimal(f["clients"])
    if egress_gbps > n["egress_link_gbps"]:
        add("fanout-bandwidth", "network.egress_link_gbps",
            f"egress rate {fmt(egress_gbps)} Gbps for {f['clients']} clients > {fmt(n['egress_link_gbps'])}")

    needed = per_shard * record_bytes * retention["retention_s"]
    if needed > retention["storage_bytes_per_shard"]:
        add("retention-capacity", "retention.storage_bytes_per_shard",
            f"retention needs {fmt(needed)} bytes/shard > declared {fmt(retention['storage_bytes_per_shard'])}")

    if o["claims_total_order"] and o["cross_shard"] in {"none", "unbounded_wall_clock"}:
        add("order-claim", "ordering.cross_shard",
            f"claims_total_order=true is not supported by cross_shard={o['cross_shard']}")
    if o["cross_shard"] == "bounded_uncertainty":
        width = o["clock_interval_width_ms"]
        if width <= 0:
            add("commit-wait-insufficient", "ordering.clock_interval_width_ms",
                "bounded_uncertainty needs a positive clock_interval_width_ms")
        else:
            required_wait = width if o["commit_timestamp"] == "latest" else width / Decimal(2)
            if o["commit_wait_ms"] < required_wait:
                add("commit-wait-insufficient", "ordering.commit_wait_ms",
                    f"commit_wait_ms {fmt(o['commit_wait_ms'])} < required {fmt(required_wait)} ms")

    if b["policy"] == "unbounded":
        add("unbounded-queue", "backpressure.policy", "backpressure policy is unbounded")
    if b["max_inflight_records"] < b["high_watermark_records"]:
        add("unbounded-queue", "backpressure.max_inflight_records",
            "max_inflight_records is below high_watermark_records")
    if (b["low_watermark_records"] >= b["high_watermark_records"]
            or b["high_watermark_records"] > b["queue_capacity_records"]):
        add("watermark-order", "backpressure.high_watermark_records",
            "require low < high <= queue_capacity_records")
    if b["reject_policy"] == "drop":
        add("durable-drop", "backpressure.reject_policy",
            "durable backpressure cannot silently drop records; reject/resync/backpressure")

    if f["zero_gap"]:
        missing = []
        if f["join_strategy"] != "snapshot_cursor_replay":
            missing.append("join_strategy must be snapshot_cursor_replay")
        if not f["durable_cursor"]:
            missing.append("durable_cursor must be true")
        if not f["snapshot"]:
            missing.append("snapshot must be true")
        if f["replay_retention_s"] < f["max_client_disconnect_s"]:
            missing.append("replay_retention_s must cover max_client_disconnect_s")
        if missing:
            add("zero-gap-join", "fanout.join_strategy", "; ".join(missing))

    if d["claim"] == "quorum" and d["ack_semantics"] == "isr_all":
        add("isr-not-quorum", "durability.ack_semantics",
            "Kafka ISR acks=all is not a fixed quorum; state a majority protocol or change the claim")
    if d["claim"] == "quorum" and d["write_ack"] * 2 <= d["replicas"]:
        add("quorum-write-ack", "durability.write_ack",
            f"write_ack {d['write_ack']} of {d['replicas']} replicas is not a majority")
    if d["claim"] != "best_effort":
        if d["ack_semantics"] == "none":
            add("ack-durability", "durability.ack_semantics",
                f"claim {d['claim']} cannot use ack_semantics=none")
        if not d["local_flush"]:
            add("ack-durability", "durability.local_flush",
                f"claim {d['claim']} needs local durable flush or a declared durable quorum protocol")
        if d["claim"] == "quorum" and d["ack_semantics"] in {"none", "local_fsync"}:
            add("ack-durability", "durability.ack_semantics",
                "quorum claim must declare majority acknowledgement")

    metrics = {
        "wire_gbps": fmt(wire_gbps),
        "egress_gbps": fmt(egress_gbps),
        "required_records": str(required_records),
        "available_ns_per_event": fmt(available_ns),
    }
    return findings, metrics


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check massive realtime data-plane arithmetic and invariants.")
    parser.add_argument("manifest", help="Data-plane plan YAML/JSON")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)
    try:
        plan = parse(load_yaml(Path(args.manifest)))
    except InputProblem as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    findings, metrics = evaluate(plan)
    summary = (
        f"{plan['name']}, {plan['workload']['shards']} shard(s), {len(findings)} fail, 0 warn "
        f"(wire {metrics['wire_gbps']} Gbps, batch {metrics['required_records']} records)"
    )
    return report(TOOL, summary, findings, [], {
        "name": plan["name"],
        "shards": plan["workload"]["shards"],
        **metrics,
    }, args.json)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
