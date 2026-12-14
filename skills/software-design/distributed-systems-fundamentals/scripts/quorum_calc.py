#!/usr/bin/env python3
"""Check replica quorum settings (N, R, W) against the consistency and fault tolerance you need.

Usage:
    python3 scripts/quorum_calc.py STORES.yaml [--json]
    python3 scripts/quorum_calc.py --n 3 --r quorum --w quorum [--domains a=1,b=1,c=1]
        [--require reads-see-latest-write] [--require no-concurrent-write-quorums]
        [--require write-survives-domain-loss] [--tolerate-node-failures K]
        [--tolerate-domain-failures K] [--json]

Input file (YAML or JSON): one store mapping, or {"stores": [...]} with several:

    stores:
      - name: orders
        replicas: 3                # N: copies of each item (replication factor)
        read: quorum               # R: replicas that must answer a read
        write: quorum              # W: replicas that must acknowledge a write
        failure_domains:           # optional: replicas per zone/rack/region; must add up to N
          zone-a: 1
          zone-b: 1
          zone-c: 1
        requires:                  # optional; without it the store is only reported
          reads_see_latest_write: true        # R + W > N
          no_concurrent_write_quorums: true   # W > N/2
          tolerate_node_failures: 1           # or {reads: 1, writes: 1}
          tolerate_domain_failures: 1         # or {reads: 1, writes: 0}
          write_survives_domain_loss: true    # W > replicas in the largest domain

R and W are integers or level names: one = 1, two = 2, three = 3, quorum = floor(N/2) + 1,
all = N. These are Apache Cassandra's single-datacenter consistency levels ("QUORUM: a majority
(n/2 + 1) of the replicas must respond"). Per-datacenter levels (LOCAL_QUORUM, EACH_QUORUM,
LOCAL_ONE) and ANY are not modelled: describe one datacenter as its own store instead.

Formulas (exact arithmetic on the input, no estimates):
  * read/write overlap   R + W > N. Every read quorum then shares at least R + W - N replicas with
                         every write quorum, so a read contacts a replica that acknowledged the
                         latest completed write (Dynamo paper: "Setting R and W such that R + W > N
                         yields a quorum-like system"; Cassandra docs: "W + R > RF").
  * write/write overlap  2W > N. Two write quorums always share a replica, so two concurrent writes
                         cannot both be acknowledged by disjoint replica sets.
  * node failures        reads still succeed with N - R replicas down, writes with N - W down.
  * majority consensus   a majority-based protocol (Raft, Paxos) with N members tolerates
                         floor((N - 1) / 2) failures; reported for comparison.
  * domain failures      worst case is losing the largest domains first: the largest k such that
                         N - (replicas in the k largest domains) >= R (reads) or >= W (writes).
  * write survives domain loss   W > replicas in the largest domain: any W acknowledging replicas
                         then span at least two domains, so losing one domain cannot lose an
                         acknowledged write.

Exit codes: 0 every declared requirement met (or none declared), 1 a requirement is not met,
2 invalid input. First output line: PASS:/FAIL:, or RESULT: when no requirement is declared.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "quorum-calc"
LEVELS = {"one": lambda n: 1, "two": lambda n: 2, "three": lambda n: 3,
          "quorum": lambda n: n // 2 + 1, "all": lambda n: n}
UNSUPPORTED_LEVELS = {"local_quorum", "each_quorum", "local_one", "any", "serial", "local_serial"}
REQUIRE_FLAGS = {
    "reads-see-latest-write": "reads_see_latest_write",
    "no-concurrent-write-quorums": "no_concurrent_write_quorums",
    "write-survives-domain-loss": "write_survives_domain_loss",
}


class InputProblem(Exception):
    pass


def load(path: Path) -> object:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    try:
        import yaml  # PyYAML, only needed for YAML input
    except ImportError as exc:
        raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
    try:
        return yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path} is not valid YAML: {exc}") from exc


def as_int(value, label: str, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise InputProblem(f"{label} must be an integer >= {minimum}, got {value!r}")
    return value


def quorum_size(value, n: int, label: str) -> tuple[int, str]:
    """Return (size, how it was given)."""
    if isinstance(value, str):
        key = value.strip().lower()
        if key.isdigit():
            value = int(key)
        elif key in LEVELS:
            size = LEVELS[key](n)
            if size > n:
                raise InputProblem(f"{label}: level {value!r} needs {size} replicas but N is {n}")
            return size, key
        elif key in UNSUPPORTED_LEVELS:
            raise InputProblem(f"{label}: level {value!r} is per-datacenter or hint-based and is not modelled; "
                               "describe one datacenter as its own store with replicas and quorum")
        else:
            raise InputProblem(f"{label}: unknown level {value!r}; use an integer or one, two, three, quorum, all")
    size = as_int(value, label, 1)
    if size > n:
        raise InputProblem(f"{label} is {size} but there are only {n} replicas")
    return size, str(size)


def read_tolerance(value, label: str) -> dict | None:
    if value is None:
        return None
    if isinstance(value, dict):
        unknown = set(value) - {"reads", "writes"}
        if unknown:
            raise InputProblem(f"{label} accepts only 'reads' and 'writes', got {sorted(unknown)}")
        return {k: as_int(value[k], f"{label}.{k}") for k in sorted(value)}
    k = as_int(value, label)
    return {"reads": k, "writes": k}


def parse_store(raw, label: str) -> dict:
    if not isinstance(raw, dict):
        raise InputProblem(f"{label} must be a mapping")
    n = as_int(raw.get("replicas"), f"{label}.replicas", 1)
    r, r_given = quorum_size(raw.get("read"), n, f"{label}.read")
    w, w_given = quorum_size(raw.get("write"), n, f"{label}.write")
    domains = raw.get("failure_domains")
    if domains is not None:
        if not isinstance(domains, dict) or not domains:
            raise InputProblem(f"{label}.failure_domains must map domain names to replica counts")
        domains = {str(k): as_int(v, f"{label}.failure_domains.{k}", 1) for k, v in domains.items()}
        if sum(domains.values()) != n:
            raise InputProblem(f"{label}.failure_domains add up to {sum(domains.values())} replicas, but replicas is {n}")
    req_raw = raw.get("requires") or {}
    if not isinstance(req_raw, dict):
        raise InputProblem(f"{label}.requires must be a mapping")
    known = {"reads_see_latest_write", "no_concurrent_write_quorums", "tolerate_node_failures",
             "tolerate_domain_failures", "write_survives_domain_loss"}
    unknown = set(req_raw) - known
    if unknown:
        raise InputProblem(f"{label}.requires has unknown keys {sorted(unknown)}; known: {sorted(known)}")
    requires = {}
    for key in ("reads_see_latest_write", "no_concurrent_write_quorums", "write_survives_domain_loss"):
        if key in req_raw:
            if not isinstance(req_raw[key], bool):
                raise InputProblem(f"{label}.requires.{key} must be true or false")
            requires[key] = req_raw[key]
    for key in ("tolerate_node_failures", "tolerate_domain_failures"):
        tol = read_tolerance(req_raw.get(key), f"{label}.requires.{key}")
        if tol is not None:
            requires[key] = tol
    needs_domains = requires.get("write_survives_domain_loss") or "tolerate_domain_failures" in requires
    if needs_domains and domains is None:
        raise InputProblem(f"{label}: domain requirements need failure_domains")
    return {"name": str(raw.get("name") or label), "n": n, "r": r, "w": w,
            "r_given": r_given, "w_given": w_given, "domains": domains, "requires": requires}


def domain_tolerance(domains: dict, n: int, need: int) -> int:
    """Largest k such that losing the k largest domains still leaves `need` replicas."""
    left, lost = n, 0
    for size in sorted(domains.values(), reverse=True):
        if left - size < need:
            break
        left -= size
        lost += 1
    return lost


def analyse(store: dict) -> dict:
    n, r, w = store["n"], store["r"], store["w"]
    result = {
        "name": store["name"], "replicas": n, "read": r, "write": w,
        "read_given": store["r_given"], "write_given": store["w_given"],
        "read_write_overlap": r + w > n,
        "min_common_replicas": max(0, r + w - n),
        "write_write_overlap": 2 * w > n,
        "node_failures_tolerated": {"reads": n - r, "writes": n - w},
        "majority_consensus_tolerates": (n - 1) // 2,
        "failure_domains": store["domains"],
    }
    if store["domains"]:
        largest = max(store["domains"].values())
        result["domain_failures_tolerated"] = {"reads": domain_tolerance(store["domains"], n, r),
                                               "writes": domain_tolerance(store["domains"], n, w)}
        result["largest_domain_replicas"] = largest
        result["write_survives_domain_loss"] = w > largest
    checks = []

    def check(rule: str, ok: bool, message: str) -> None:
        checks.append({"rule": rule, "ok": ok, "message": message})

    req = store["requires"]
    if req.get("reads_see_latest_write"):
        check("reads-see-latest-write", result["read_write_overlap"],
              f"R + W = {r + w} {'>' if r + w > n else '<='} N = {n}"
              + ("" if r + w > n else f"; raise R or W so that R + W >= {n + 1}"))
    if req.get("no_concurrent_write_quorums"):
        check("no-concurrent-write-quorums", result["write_write_overlap"],
              f"2W = {2 * w} {'>' if 2 * w > n else '<='} N = {n}"
              + ("" if 2 * w > n else f"; use W >= {n // 2 + 1}"))
    for kind in ("reads", "writes"):
        want = req.get("tolerate_node_failures", {}).get(kind)
        if want is not None:
            have = result["node_failures_tolerated"][kind]
            check(f"node-failures-{kind}", have >= want,
                  f"{kind} survive {have} replica failure(s); required {want}")
        want = req.get("tolerate_domain_failures", {}).get(kind)
        if want is not None:
            have = result["domain_failures_tolerated"][kind]
            check(f"domain-failures-{kind}", have >= want,
                  f"{kind} survive loss of {have} failure domain(s) (largest first); required {want}")
    if req.get("write_survives_domain_loss"):
        largest = result["largest_domain_replicas"]
        check("write-survives-domain-loss", result["write_survives_domain_loss"],
              f"W = {w} {'>' if w > largest else '<='} {largest} replicas in the largest domain"
              + ("" if w > largest else "; W acknowledgements can all come from one domain"))
    checks.sort(key=lambda c: (c["ok"], c["rule"]))
    result["requirements"] = checks
    result["ok"] = all(c["ok"] for c in checks)
    return result


def render(report: dict) -> str:
    stores = report["stores"]
    failed = [s["name"] for s in stores if not s["ok"]]
    declared = sum(len(s["requirements"]) for s in stores)
    if not declared:
        head = f"RESULT: {len(stores)} store(s), no requirements declared"
    elif failed:
        head = f"FAIL: {len(failed)} of {len(stores)} store(s) miss a requirement: {', '.join(failed)}"
    else:
        head = f"PASS: {len(stores)} store(s), all {declared} declared requirement(s) met"
    lines = [head]
    for s in stores:
        n, r, w = s["replicas"], s["read"], s["write"]
        lines.append(f"{s['name']} (N={n}, R={r} [{s['read_given']}], W={w} [{s['write_given']}])")
        ov = "yes" if s["read_write_overlap"] else "no"
        lines.append(f"  read/write overlap  R+W>N : {ov} ({r + w} vs {n}; at least {s['min_common_replicas']} replica(s) in common)")
        lines.append(f"  write/write overlap 2W>N  : {'yes' if s['write_write_overlap'] else 'no'} ({2 * w} vs {n})")
        nf = s["node_failures_tolerated"]
        lines.append(f"  node failures tolerated   : reads {nf['reads']}, writes {nf['writes']} "
                     f"(a majority-consensus group of {n} tolerates {s['majority_consensus_tolerates']})")
        if s["failure_domains"]:
            df = s["domain_failures_tolerated"]
            lines.append(f"  domain failures tolerated : reads {df['reads']}, writes {df['writes']} of "
                         f"{len(s['failure_domains'])} domains; acknowledged write survives one domain loss: "
                         f"{'yes' if s['write_survives_domain_loss'] else 'no'} (largest domain holds {s['largest_domain_replicas']})")
        for c in s["requirements"]:
            lines.append(f"  [{'PASS' if c['ok'] else 'FAIL'}] {c['rule']}: {c['message']}")
    return "\n".join(lines)


def from_flags(args) -> list[dict]:
    raw = {"name": "store", "replicas": args.n, "read": args.r, "write": args.w, "requires": {}}
    if args.domains:
        domains = {}
        for part in args.domains.split(","):
            name, sep, count = part.partition("=")
            if not sep or not name.strip() or not count.strip().isdigit():
                raise InputProblem(f"--domains expects name=count pairs, got {part!r}")
            domains[name.strip()] = int(count)
        raw["failure_domains"] = domains
    for flag in args.require or []:
        raw["requires"][REQUIRE_FLAGS[flag]] = True
    if args.tolerate_node_failures is not None:
        raw["requires"]["tolerate_node_failures"] = args.tolerate_node_failures
    if args.tolerate_domain_failures is not None:
        raw["requires"]["tolerate_domain_failures"] = args.tolerate_domain_failures
    return [parse_store(raw, "store")]


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file", nargs="?", type=Path, help="YAML or JSON file with one store or a 'stores' list")
    parser.add_argument("--n", type=int, help="replicas (replication factor)")
    parser.add_argument("--r", help="read quorum: integer or one/two/three/quorum/all")
    parser.add_argument("--w", help="write quorum: integer or one/two/three/quorum/all")
    parser.add_argument("--domains", help="replicas per failure domain, e.g. zone-a=1,zone-b=1,zone-c=1")
    parser.add_argument("--require", action="append", choices=sorted(REQUIRE_FLAGS), help="requirement to enforce (repeatable)")
    parser.add_argument("--tolerate-node-failures", type=int, help="replica failures reads and writes must survive")
    parser.add_argument("--tolerate-domain-failures", type=int, help="whole-domain failures reads and writes must survive")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        flag_mode = any(v is not None for v in (args.n, args.r, args.w))
        if args.file and flag_mode:
            raise InputProblem("give either a file or --n/--r/--w, not both")
        if flag_mode:
            if None in (args.n, args.r, args.w):
                raise InputProblem("--n, --r and --w are all required without a file")
            stores = from_flags(args)
        elif args.file:
            if args.require or args.domains or args.tolerate_node_failures is not None or args.tolerate_domain_failures is not None:
                raise InputProblem("with a file, declare requirements under 'requires' in the file")
            data = load(args.file)
            if isinstance(data, dict) and "stores" in data:
                raw_stores = data["stores"]
                if not isinstance(raw_stores, list) or not raw_stores:
                    raise InputProblem("'stores' must be a non-empty list")
            elif isinstance(data, dict):
                raw_stores = [data]
            else:
                raise InputProblem("the file must contain a store mapping or a 'stores' list")
            labels = [f"stores[{i}]" for i in range(1, len(raw_stores) + 1)] if "stores" in data else ["store"]
            stores = [parse_store(s, label) for s, label in zip(raw_stores, labels)]
            names = [s["name"] for s in stores]
            if len(set(names)) != len(names):
                raise InputProblem("store names must be unique")
        else:
            raise InputProblem("give a file, or --n, --r and --w")
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    results = [analyse(s) for s in stores]
    report = {"schema_version": 1, "tool": TOOL, "ok": all(s["ok"] for s in results), "stores": results}
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
