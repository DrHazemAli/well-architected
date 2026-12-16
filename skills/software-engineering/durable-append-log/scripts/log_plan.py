#!/usr/bin/env python3
"""Check a durable append-only log plan: batching, alignment, durability and retention.

Usage:
    python3 scripts/log_plan.py LOG.yaml [--json]

Input is a YAML or JSON manifest:

    schema_version: 1
    name: orders-log
    shards: 1024
    append_rate_per_s: 10000000
    record: {payload_bytes: 512, header_bytes: 24, checksum_bytes: 4}
    storage:
      ack_after: flushed            # appended | flushed | replicated
      sync_primitive: fdatasync     # none | fdatasync | fsync | o_sync | o_dsync | fua | nvme_flush
      direct_io: true
      alignment: {block_bytes: 4096, offset_bytes: 4096, length_bytes: 4096, buffer_bytes: 4096}
      volatile_write_cache: true
      fua: false
      flush_before_ack: true
      checksum_algorithm: crc32c
      torn_tail: truncate           # truncate | reject | ignore
      max_record_bytes: 65536
      segment_bytes: 1073741824
      retention_s: 60
      storage_bytes_per_shard: 400000000
      max_flushes_per_s: 1500000
    group_commit:
      flush_latency_ms: 1
      max_batch_records: 10
      max_batch_bytes: 8192

Rules:
  * Per-shard batch requirement is ceil((append_rate_per_s / shards) * flush_latency_ms / 1000);
    both max_batch_records and max_batch_bytes must cover it.
  * O_DIRECT needs declared alignment multiples; O_DIRECT alone is not a durability primitive.
  * A durable ACK must not be issued after append-only, and needs a sync primitive.
  * With a volatile write cache, FUA or a flush before ACK must be declared.
  * A checksum algorithm is required; truncate recovery needs one, and ignore is rejected.
  * Records must fit a segment; retention must fit storage_bytes_per_shard; required flush rate
    must fit max_flushes_per_s when declared.

Exit 0 pass, 1 findings, 2 invalid input. Deterministic: standard library plus PyYAML;
no device, clock, network or code execution.
"""
from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal, ROUND_CEILING
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "log-plan"
ACK_AFTER = {"appended", "flushed", "replicated"}
SYNC_PRIMITIVES = {"none", "fdatasync", "fsync", "o_sync", "o_dsync", "fua", "nvme_flush"}
TORN_TAIL = {"truncate", "reject", "ignore"}
TOP_KEYS = {"schema_version", "name", "shards", "append_rate_per_s", "record", "storage", "group_commit"}
RECORD_KEYS = {"payload_bytes", "header_bytes", "checksum_bytes"}
STORAGE_KEYS = {
    "ack_after", "sync_primitive", "direct_io", "alignment", "volatile_write_cache", "fua",
    "flush_before_ack", "checksum_algorithm", "torn_tail", "max_record_bytes", "segment_bytes",
    "retention_s", "storage_bytes_per_shard", "max_flushes_per_s",
}
ALIGNMENT_KEYS = {"block_bytes", "offset_bytes", "length_bytes", "buffer_bytes"}
GROUP_KEYS = {"flush_latency_ms", "max_batch_records", "max_batch_bytes"}


class InputProblem(Exception):
    pass


def mapping(value: Any, where: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise InputProblem(f"{where} must be a mapping")
    return value


def allowed(value: dict[str, Any], keys: set[str], where: str) -> None:
    extra = set(value) - keys
    if extra:
        raise InputProblem(f"{where}: unknown keys {sorted(extra)}")


def string(value: Any, where: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InputProblem(f"{where} must be a non-empty string")
    return value


def boolean(value: Any, where: str) -> bool:
    if not isinstance(value, bool):
        raise InputProblem(f"{where} must be true or false")
    return value


def integer(value: Any, where: str, *, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise InputProblem(f"{where} must be an integer >= {minimum}")
    return value


def number(value: Any, where: str, *, positive: bool = False) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputProblem(f"{where} must be a number")
    result = Decimal(str(value))
    if not result.is_finite() or result < 0 or (positive and result <= 0):
        raise InputProblem(f"{where} must be a {'positive' if positive else 'non-negative'} finite number")
    return result


def parse_manifest(raw: Any) -> dict[str, Any]:
    root = mapping(raw, "manifest")
    allowed(root, TOP_KEYS, "manifest")
    if root.get("schema_version") != 1:
        raise InputProblem("schema_version must be 1")
    name = string(root.get("name"), "name")
    shards = integer(root.get("shards"), "shards", minimum=1)
    rate = number(root.get("append_rate_per_s"), "append_rate_per_s", positive=True)

    record_raw = mapping(root.get("record"), "record")
    allowed(record_raw, RECORD_KEYS, "record")
    record = {
        "payload_bytes": integer(record_raw.get("payload_bytes"), "record.payload_bytes", minimum=1),
        "header_bytes": integer(record_raw.get("header_bytes"), "record.header_bytes"),
        "checksum_bytes": integer(record_raw.get("checksum_bytes"), "record.checksum_bytes"),
    }

    storage_raw = mapping(root.get("storage"), "storage")
    allowed(storage_raw, STORAGE_KEYS, "storage")
    ack_after = string(storage_raw.get("ack_after"), "storage.ack_after")
    if ack_after not in ACK_AFTER:
        raise InputProblem(f"storage.ack_after must be one of {sorted(ACK_AFTER)}")
    sync = string(storage_raw.get("sync_primitive"), "storage.sync_primitive")
    if sync not in SYNC_PRIMITIVES:
        raise InputProblem(f"storage.sync_primitive must be one of {sorted(SYNC_PRIMITIVES)}")
    torn = string(storage_raw.get("torn_tail"), "storage.torn_tail")
    if torn not in TORN_TAIL:
        raise InputProblem(f"storage.torn_tail must be one of {sorted(TORN_TAIL)}")
    alignment_raw = mapping(storage_raw.get("alignment"), "storage.alignment")
    allowed(alignment_raw, ALIGNMENT_KEYS, "storage.alignment")
    alignment = {
        key: integer(alignment_raw.get(key), f"storage.alignment.{key}", minimum=1)
        for key in sorted(ALIGNMENT_KEYS) if key != "offset_bytes"
    }
    alignment["offset_bytes"] = integer(alignment_raw.get("offset_bytes"), "storage.alignment.offset_bytes")
    storage = {
        "ack_after": ack_after,
        "sync_primitive": sync,
        "direct_io": boolean(storage_raw.get("direct_io"), "storage.direct_io"),
        "alignment": alignment,
        "volatile_write_cache": boolean(storage_raw.get("volatile_write_cache"), "storage.volatile_write_cache"),
        "fua": boolean(storage_raw.get("fua"), "storage.fua"),
        "flush_before_ack": boolean(storage_raw.get("flush_before_ack"), "storage.flush_before_ack"),
        "checksum_algorithm": string(storage_raw.get("checksum_algorithm"), "storage.checksum_algorithm"),
        "torn_tail": torn,
        "max_record_bytes": integer(storage_raw.get("max_record_bytes"), "storage.max_record_bytes", minimum=1),
        "segment_bytes": integer(storage_raw.get("segment_bytes"), "storage.segment_bytes", minimum=1),
        "retention_s": number(storage_raw.get("retention_s"), "storage.retention_s", positive=True),
        "storage_bytes_per_shard": number(storage_raw.get("storage_bytes_per_shard"), "storage.storage_bytes_per_shard", positive=True),
        "max_flushes_per_s": (
            number(storage_raw["max_flushes_per_s"], "storage.max_flushes_per_s", positive=True)
            if "max_flushes_per_s" in storage_raw else None
        ),
    }

    group_raw = mapping(root.get("group_commit"), "group_commit")
    allowed(group_raw, GROUP_KEYS, "group_commit")
    group = {
        "flush_latency_ms": number(group_raw.get("flush_latency_ms"), "group_commit.flush_latency_ms", positive=True),
        "max_batch_records": integer(group_raw.get("max_batch_records"), "group_commit.max_batch_records", minimum=1),
        "max_batch_bytes": integer(group_raw.get("max_batch_bytes"), "group_commit.max_batch_bytes", minimum=1),
    }
    return {
        "name": name, "shards": shards, "rate": rate, "record": record,
        "storage": storage, "group": group,
    }


def fmt(value: Decimal) -> str:
    text = format(value.normalize(), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def evaluate(plan: dict[str, Any]) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    storage = plan["storage"]
    group = plan["group"]
    record = plan["record"]
    record_bytes = Decimal(record["payload_bytes"] + record["header_bytes"] + record["checksum_bytes"])
    per_shard_rate = plan["rate"] / Decimal(plan["shards"])
    required_records = int(
        (per_shard_rate * group["flush_latency_ms"] / Decimal(1000)).to_integral_value(rounding=ROUND_CEILING)
    )
    required_bytes = Decimal(required_records) * record_bytes

    def add(rule: str, locator: str, message: str) -> None:
        findings.append({"rule": rule, "locator": locator, "severity": "FAIL", "message": message})

    if group["max_batch_records"] < required_records:
        add("group-commit-batch", "group_commit.max_batch_records",
            f"max_batch_records {group['max_batch_records']} is below required {required_records} "
            f"for {fmt(per_shard_rate)} events/s per shard over {fmt(group['flush_latency_ms'])} ms")
    if Decimal(group["max_batch_bytes"]) < required_bytes:
        add("group-commit-batch", "group_commit.max_batch_bytes",
            f"max_batch_bytes {group['max_batch_bytes']} is below required {fmt(required_bytes)} bytes")

    if storage["direct_io"]:
        alignment = storage["alignment"]
        block = alignment["block_bytes"]
        bad = [key for key in ("offset_bytes", "length_bytes", "buffer_bytes")
               if alignment[key] % block != 0]
        if bad:
            add("o-direct-alignment", "storage.alignment",
                f"O_DIRECT offset/length/buffer must be multiples of block_bytes {block}; bad: {', '.join(bad)}")
        if storage["sync_primitive"] == "none":
            add("o-direct-not-durable", "storage.sync_primitive",
                "O_DIRECT alone is not a durability primitive; declare fsync/fdatasync/O_SYNC or FUA/flush")

    if storage["ack_after"] == "appended":
        add("ack-not-durable", "storage.ack_after",
            "ack_after is appended; an ACK before flush/replication is not durable")
    if storage["sync_primitive"] == "none":
        add("ack-not-durable", "storage.sync_primitive",
            "sync_primitive is none; acknowledged data has no nonvolatile durability primitive")
    if storage["volatile_write_cache"] and not storage["fua"] and not storage["flush_before_ack"]:
        add("cache-flush-missing", "storage.flush_before_ack",
            "volatile write cache is enabled but neither FUA nor flush_before_ack is declared")

    algorithm = storage["checksum_algorithm"].strip().lower()
    missing_checksum = algorithm in {"", "none", "off"}
    if missing_checksum:
        add("checksum-missing", "storage.checksum_algorithm",
            "a durable log needs an explicit record checksum algorithm")
    if storage["torn_tail"] == "ignore" or (storage["torn_tail"] == "truncate" and missing_checksum):
        add("torn-write-unchecked", "storage.torn_tail",
            "torn-tail truncation needs a checksum; ignoring torn tails is rejected")
    if Decimal(storage["max_record_bytes"]) > Decimal(storage["segment_bytes"]) or record_bytes > Decimal(storage["segment_bytes"]):
        add("record-exceeds-segment", "storage.segment_bytes",
            f"record limit {storage['max_record_bytes']} or record size {fmt(record_bytes)} "
            f"exceeds segment_bytes {storage['segment_bytes']}")

    needed = per_shard_rate * record_bytes * storage["retention_s"]
    if needed > storage["storage_bytes_per_shard"]:
        add("retention-capacity", "storage.storage_bytes_per_shard",
            f"retention needs {fmt(needed)} bytes per shard, above declared {fmt(storage['storage_bytes_per_shard'])}")

    if storage["max_flushes_per_s"] is not None:
        required_flushes = Decimal(plan["shards"]) * Decimal(1000) / group["flush_latency_ms"]
        if required_flushes > storage["max_flushes_per_s"]:
            add("flush-capacity-exceeded", "storage.max_flushes_per_s",
                f"required {fmt(required_flushes)} flushes/s exceeds declared {fmt(storage['max_flushes_per_s'])}")

    return findings


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a durable append log plan.")
    parser.add_argument("manifest", help="Log plan YAML/JSON manifest")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)
    try:
        raw = yaml.safe_load(Path(args.manifest).read_text(encoding="utf-8"))
        plan = parse_manifest(raw)
    except OSError as exc:
        print(f"ERROR: cannot read {args.manifest}: {exc}", file=sys.stderr)
        return 2
    except yaml.YAMLError as exc:
        print(f"ERROR: invalid YAML: {exc}", file=sys.stderr)
        return 2
    except InputProblem as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    findings = evaluate(plan)
    findings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    ok = not findings
    record_bytes = plan["record"]["payload_bytes"] + plan["record"]["header_bytes"] + plan["record"]["checksum_bytes"]
    if args.json:
        print(json.dumps({
            "schema_version": 1, "tool": TOOL, "ok": ok, "name": plan["name"],
            "shards": plan["shards"], "record_bytes": record_bytes,
            "findings": findings, "warnings": [],
        }, indent=2, sort_keys=True))
    else:
        status = "PASS" if ok else "FAIL"
        print(f"{status}: {plan['name']}, {plan['shards']} shard(s), {len(findings)} fail, 0 warn")
        for finding in findings:
            print(f"[FAIL] {finding['rule']}: {finding['locator']}: {finding['message']}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
