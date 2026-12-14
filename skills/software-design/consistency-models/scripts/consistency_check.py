#!/usr/bin/env python3
"""Check a consistency manifest: model, mechanism, read paths and evidence.

Usage:
    python3 scripts/consistency_check.py CONSISTENCY.yaml [--json]

Input: a YAML (or JSON) manifest:

    schema_version: 1
    system: shop
    invariants:
      - id: order-total
        statement: "order total equals the sum of its lines"
        owner: ordering
        scope: single-aggregate
        model: strict-serializable
        staleness_seconds: 0
        mechanism: single-node-transaction
        verification: tests/order-total.test.ts
    stores:
      - name: orders-primary
        role: write
        replication: sync
      - name: orders-replica
        role: read
        replication: async
        max_staleness_seconds: 2
    sessions:
      - name: checkout
        read_your_writes: true
        monotonic_reads: true
        sticky: true

Rules:
  * Every invariant names a statement, owner, scope, model, staleness, mechanism and verification
    file. Strong models (linearizable, serializable, strict serializable) require staleness 0.
  * A strong invariant may not coexist with an asynchronous read store; a session guarantee is
    weaker than a global strong model.
  * Eventual and bounded-staleness invariants require a conflict-resolution rule, a reconciliation
    path, a staleness metric and a positive staleness budget.
  * A quorum store must satisfy write_quorum + read_quorum > replicas; overlap is necessary, not
    sufficient for linearizability.
  * A cross-service strong invariant requires consensus or two-phase commit; a saga is not strong.
  * A strong invariant may not coexist with a cache that has invalidation: none.
  * Every verification path must exist.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid manifest. `--json` prints
`schema_version`, `tool`, `ok`, `invariants`, `stores`, `findings` and `warnings`.

Deterministic: standard library plus PyYAML; files and findings are sorted; no clock, randomness or
network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "consistency-check"
MODELS = {"strict-serializable", "linearizable", "serializable", "snapshot-isolation",
          "repeatable-read", "read-committed", "causal", "read-your-writes", "monotonic-reads",
          "bounded-staleness", "eventual"}
STRONG = {"strict-serializable", "linearizable", "serializable"}
EVENTUAL = {"bounded-staleness", "eventual"}
SCOPES = {"single-node", "single-aggregate", "cross-aggregate", "cross-service"}
MECHANISMS = {"single-node-transaction", "optimistic-concurrency", "pessimistic-lock", "consensus",
              "quorum", "session-token", "saga", "outbox", "crdt", "two-phase-commit", "custom"}
ROLES = {"write", "read", "cache"}
REPLICATIONS = {"none", "sync", "async", "quorum"}
INVALIDATIONS = {"none", "ttl", "versioned"}
ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class ManifestError(Exception):
    pass


def as_list(value: object, where: str) -> list:
    if not isinstance(value, list):
        raise ManifestError(f"{where} must be a list")
    return value


def as_string(value: object, where: str) -> str:
    if not isinstance(value, str) or not value:
        raise ManifestError(f"{where} must be a non-empty string")
    return value


def load_manifest(path: Path) -> dict:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ManifestError(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise ManifestError(f"{path}: invalid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise ManifestError("manifest must be a mapping")
    allowed = {"schema_version", "system", "invariants", "stores", "sessions"}
    extra = set(data) - allowed
    if extra:
        raise ManifestError(f"unknown keys: {sorted(extra)}")
    if data.get("schema_version") != 1:
        raise ManifestError("schema_version must be 1")
    system = as_string(data.get("system"), "system")
    invariants_value = as_list(data.get("invariants"), "invariants")
    if not invariants_value:
        raise ManifestError("invariants must be a non-empty list")
    invariants: list[dict] = []
    ids: set[str] = set()
    root = path.parent
    for index, item in enumerate(invariants_value):
        where = f"invariants[{index}]"
        if not isinstance(item, dict):
            raise ManifestError(f"{where} must be a mapping")
        extra = set(item) - {"id", "statement", "owner", "scope", "model", "staleness_seconds",
                             "mechanism", "verification", "conflict_resolution", "reconciliation",
                             "staleness_metric"}
        if extra:
            raise ManifestError(f"{where}: unknown keys {sorted(extra)}")
        for key in ("id", "statement", "owner", "scope", "model", "mechanism", "verification"):
            as_string(item.get(key), f"{where}.{key}")
        invariant_id = item["id"]
        if not ID_RE.fullmatch(invariant_id) or invariant_id in ids:
            raise ManifestError(f"{where}.id must be unique kebab-case")
        ids.add(invariant_id)
        if item["scope"] not in SCOPES:
            raise ManifestError(f"{where}.scope must be one of {sorted(SCOPES)}")
        if item["model"] not in MODELS:
            raise ManifestError(f"{where}.model must be one of {sorted(MODELS)}")
        if item["mechanism"] not in MECHANISMS:
            raise ManifestError(f"{where}.mechanism must be one of {sorted(MECHANISMS)}")
        staleness = item.get("staleness_seconds")
        if not isinstance(staleness, (int, float)) or isinstance(staleness, bool) or staleness < 0:
            raise ManifestError(f"{where}.staleness_seconds must be a non-negative number")
        if not (root / item["verification"]).exists():
            raise ManifestError(f"{where}.verification does not exist: {item['verification']}")
        for key in ("conflict_resolution", "reconciliation", "staleness_metric"):
            if key in item:
                as_string(item[key], f"{where}.{key}")
        invariants.append(item)
    stores: list[dict] = []
    for index, item in enumerate(as_list(data.get("stores", []), "stores")):
        where = f"stores[{index}]"
        if not isinstance(item, dict):
            raise ManifestError(f"{where} must be a mapping")
        extra = set(item) - {"name", "role", "replication", "replicas", "write_quorum",
                             "read_quorum", "max_staleness_seconds", "invalidation"}
        if extra:
            raise ManifestError(f"{where}: unknown keys {sorted(extra)}")
        as_string(item.get("name"), f"{where}.name")
        if item.get("role") not in ROLES:
            raise ManifestError(f"{where}.role must be one of {sorted(ROLES)}")
        if "replication" in item and item["replication"] not in REPLICATIONS:
            raise ManifestError(f"{where}.replication must be one of {sorted(REPLICATIONS)}")
        if item.get("role") in {"write", "read"} and "replication" not in item:
            raise ManifestError(f"{where}.replication is required for a write or read store")
        if item.get("role") == "cache" and item.get("invalidation") not in INVALIDATIONS:
            raise ManifestError(f"{where}.invalidation must be one of {sorted(INVALIDATIONS)}")
        for key in ("replicas", "write_quorum", "read_quorum"):
            if key in item and (not isinstance(item[key], int) or isinstance(item[key], bool) or item[key] < 1):
                raise ManifestError(f"{where}.{key} must be a positive integer")
        if "max_staleness_seconds" in item and (
                not isinstance(item["max_staleness_seconds"], (int, float)) or
                isinstance(item["max_staleness_seconds"], bool) or item["max_staleness_seconds"] < 0):
            raise ManifestError(f"{where}.max_staleness_seconds must be non-negative")
        stores.append(item)
    sessions: list[dict] = []
    for index, item in enumerate(as_list(data.get("sessions", []), "sessions")):
        where = f"sessions[{index}]"
        if not isinstance(item, dict):
            raise ManifestError(f"{where} must be a mapping")
        extra = set(item) - {"name", "read_your_writes", "monotonic_reads", "sticky"}
        if extra:
            raise ManifestError(f"{where}: unknown keys {sorted(extra)}")
        as_string(item.get("name"), f"{where}.name")
        for key in ("read_your_writes", "monotonic_reads", "sticky"):
            if key in item and not isinstance(item[key], bool):
                raise ManifestError(f"{where}.{key} must be true or false")
        sessions.append(item)
    return {"system": system, "invariants": invariants, "stores": stores, "sessions": sessions}


def check(path: Path) -> tuple[int, dict]:
    loaded = load_manifest(path)
    findings: list[dict] = []
    invariants = loaded["invariants"]
    stores = loaded["stores"]
    strong = any(item["model"] in STRONG for item in invariants)
    async_reads = [store for store in stores if store["role"] == "read" and
                   store.get("replication") == "async"]
    for invariant in invariants:
        if invariant["model"] in STRONG and invariant["staleness_seconds"] != 0:
            findings.append({"kind": "strong-staleness", "id": invariant["id"],
                             "message": "a strong model requires staleness_seconds 0"})
        if invariant["model"] in STRONG and async_reads:
            findings.append({"kind": "strong-async-read", "id": invariant["id"],
                             "message": "a strong invariant cannot coexist with an asynchronous "
                                        "read store"})
        if invariant["model"] in EVENTUAL:
            missing = [key for key in ("conflict_resolution", "reconciliation", "staleness_metric")
                       if not invariant.get(key)]
            if missing:
                findings.append({"kind": "eventual-incomplete", "id": invariant["id"],
                                 "message": "eventual consistency needs " + ", ".join(missing)})
            if invariant["staleness_seconds"] <= 0:
                findings.append({"kind": "eventual-incomplete", "id": invariant["id"],
                                 "message": "eventual consistency needs a positive staleness budget"})
        if invariant["scope"] == "cross-service" and invariant["model"] in STRONG and \
                invariant["mechanism"] not in {"consensus", "two-phase-commit"}:
            findings.append({"kind": "cross-service-strong", "id": invariant["id"],
                             "message": "cross-service strong consistency needs consensus or 2PC"})
    for store in stores:
        if store.get("replication") == "quorum":
            replicas = store.get("replicas")
            write = store.get("write_quorum")
            read = store.get("read_quorum")
            if not all(isinstance(value, int) for value in (replicas, write, read)):
                findings.append({"kind": "quorum-no-overlap", "id": store["name"],
                                 "message": "a quorum store needs replicas, write_quorum and read_quorum"})
            elif write + read <= replicas:
                findings.append({"kind": "quorum-no-overlap", "id": store["name"],
                                 "message": f"W + R = {write + read} <= N = {replicas}; read and "
                                            f"write sets may not overlap"})
    if strong:
        for store in stores:
            if store["role"] == "cache" and store.get("invalidation") == "none":
                findings.append({"kind": "cache-no-invalidation", "id": store["name"],
                                 "message": "a strong invariant cannot use a cache with no invalidation"})
    findings.sort(key=lambda item: (item["kind"], item["id"], item["message"]))
    payload = {
        "schema_version": 1, "tool": TOOL, "ok": not findings, "system": loaded["system"],
        "invariants": len(invariants), "stores": len(stores), "findings": findings, "warnings": [],
    }
    return (0 if not findings else 1), payload


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a consistency manifest.")
    parser.add_argument("manifest", help="YAML or JSON consistency manifest")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        code, payload = check(Path(args.manifest))
    except ManifestError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
        return code
    status = "PASS" if payload["ok"] else "FAIL"
    print(f"{status}: {payload['invariants']} invariants, {payload['stores']} stores, "
          f"{len(payload['findings'])} fail, {len(payload['warnings'])} warn")
    for finding in payload["findings"]:
        print(f"[FAIL] {finding['kind']}: {finding['id']} ({finding['message']})")
    for warning in payload["warnings"]:
        print(f"[WARN] {warning['kind']}: {warning['id']} ({warning['message']})")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
