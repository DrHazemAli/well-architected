#!/usr/bin/env python3
"""Simulate a partitioning scheme on real key counts: per-partition load, skew, hot keys and keys moved on resize.

Usage:
    python3 scripts/shard_skew.py KEYS.csv --partitions N [--scheme hash-mod|ring] [--vnodes V]
        [--resize M] [--max-skew R] [--top K] [--key-column key] [--count-column count] [--json]

Input: a CSV file with a header row; one row per key (tenant id, customer id, device id ...) and
its load (rows, requests per second, bytes: any non-negative integer measure, used consistently).
Lines starting with '#' are comments. Every key must appear once.

    key,count
    tenant-0001,120000
    tenant-0002,850

Schemes (partitions are named p0 .. p{N-1}):
  hash-mod  partition = H(key) mod N.
  ring      consistent hashing: each partition owns V virtual nodes (tokens) on a 64-bit ring at
            H("p{i}#vnode-{v}"); a key belongs to the first token at or after H(key), wrapping
            around (Karger et al. 1997; Dynamo's virtual nodes). Default V = 64.
  H(x) = the first 8 bytes of SHA-256 of the UTF-8 text, as a big-endian unsigned integer.
  Python's built-in hash() is never used: it is randomised per process for strings.

Metrics:
  load(p)       sum of counts of the keys in partition p.
  mean          total load / N (empty partitions count).
  skew          max load / mean. 1.0 is perfect balance. Gate: FAIL when skew > --max-skew.
  ring share    (ring only) the fraction of the hash ring a partition owns, times N; 1.0 is a
                fair share. More virtual nodes bring it closer to 1.0; the rest of the skew
                comes from where the individual keys land and from their sizes.
  hot keys      the --top largest keys and their share of the total. A key whose own load
                exceeds the mean partition load makes skew > 1 under any key-to-partition
                mapping; such keys need splitting (a key suffix, a sub-partition) or their own
                partition, not a better hash.
  resize        with --resize M, the keys (and load) whose partition changes from N to M
                partitions under the same scheme, compared with the minimum any scheme must
                move: |M - N| / max(M, N) of the keys when partitions are added or removed
                evenly. hash-mod moves most keys; consistent hashing moves close to the minimum.

Exit codes: 0 pass (or no --max-skew given: output starts with RESULT:), 1 skew above --max-skew,
2 invalid input.
Deterministic: standard library only; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import bisect
import csv
import hashlib
import json
import sys
from pathlib import Path

TOOL = "shard-skew"
MAX_PARTITIONS = 100_000
MAX_RING_TOKENS = 2_000_000


class InputProblem(Exception):
    pass


def h64(text: str) -> int:
    return int.from_bytes(hashlib.sha256(text.encode("utf-8")).digest()[:8], "big")


def read_counts(path: Path, key_col: str, count_col: str) -> dict[str, int]:
    try:
        with path.open(encoding="utf-8", newline="") as handle:
            lines = [line for line in handle if line.strip() and not line.lstrip().startswith("#")]
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    except UnicodeDecodeError as exc:
        raise InputProblem(f"{path} is not UTF-8 text: {exc}") from exc
    reader = csv.DictReader(lines)
    if not reader.fieldnames or key_col not in reader.fieldnames or count_col not in reader.fieldnames:
        raise InputProblem(f"the header must contain the columns '{key_col}' and '{count_col}' "
                           f"(found {reader.fieldnames})")
    counts: dict[str, int] = {}
    for line_no, row in enumerate(reader, 2):
        key = (row.get(key_col) or "").strip()
        raw = (row.get(count_col) or "").strip()
        if not key:
            raise InputProblem(f"data row {line_no - 1}: empty key")
        if not raw.isdigit():
            raise InputProblem(f"data row {line_no - 1} ({key}): count must be a non-negative integer, got {raw!r}")
        if key in counts:
            raise InputProblem(f"key '{key}' appears twice; aggregate the counts first")
        counts[key] = int(raw)
    if not counts:
        raise InputProblem("the file has no data rows")
    return counts


class Partitioner:
    def __init__(self, scheme: str, n: int, vnodes: int):
        self.scheme, self.n = scheme, n
        if scheme == "ring":
            tokens = sorted((h64(f"p{p}#vnode-{v}"), p, v) for p in range(n) for v in range(vnodes))
            self.points = [t[0] for t in tokens]
            self.owners = [t[1] for t in tokens]
            # Share of the 64-bit ring each partition owns: the arc that ends at each of its tokens.
            arcs, previous = [0] * n, self.points[-1] - 2 ** 64
            for point, owner in zip(self.points, self.owners):
                arcs[owner] += point - previous
                previous = point
            self.ring_share = [a * n / 2 ** 64 for a in arcs]  # 1.0 = exactly 1/N of the ring

    def __call__(self, key_hash: int) -> int:
        if self.scheme == "hash-mod":
            return key_hash % self.n
        i = bisect.bisect_left(self.points, key_hash)
        return self.owners[i % len(self.owners)]


def distribute(counts: dict[str, int], hashes: dict[str, int], part: Partitioner) -> tuple[list[int], list[int], dict[str, int]]:
    load, keys, where = [0] * part.n, [0] * part.n, {}
    for key in sorted(counts):
        p = part(hashes[key])
        where[key] = p
        load[p] += counts[key]
        keys[p] += 1
    return load, keys, where


def fmt(x: float) -> str:
    return f"{x:.3f}"


def analyse(counts: dict[str, int], scheme: str, n: int, vnodes: int, resize: int | None,
            max_skew: float | None, top: int) -> dict:
    hashes = {k: h64(k) for k in counts}
    total = sum(counts.values())
    partitioner = Partitioner(scheme, n, vnodes)
    load, nkeys, where = distribute(counts, hashes, partitioner)
    mean = total / n
    skew = (max(load) / mean) if total else 1.0
    hottest = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:top]
    report = {
        "schema_version": 1, "tool": TOOL, "scheme": scheme, "partitions": n,
        "vnodes": vnodes if scheme == "ring" else None,
        "keys": len(counts), "total_load": total, "mean_load": round(mean, 6),
        "max_load": max(load), "min_load": min(load), "skew": round(skew, 6), "max_skew": max_skew,
        "per_partition": [{"partition": f"p{p}", "keys": nkeys[p], "load": load[p],
                           "ratio_to_mean": round(load[p] / mean, 6) if mean else 0.0,
                           "ring_share": round(partitioner.ring_share[p], 6) if scheme == "ring" else None}
                          for p in range(n)],
        "hot_keys": [{"key": k, "load": c, "share": round(c / total, 6) if total else 0.0,
                      "partition": f"p{where[k]}", "exceeds_mean_partition": c > mean} for k, c in hottest],
        "keys_exceeding_mean_partition": sorted(k for k, c in counts.items() if c > mean),
    }
    if resize is not None:
        _, _, where2 = distribute(counts, hashes, Partitioner(scheme, resize, vnodes))
        moved = sorted(k for k in counts if where[k] != where2[k])
        moved_load = sum(counts[k] for k in moved)
        report["resize"] = {
            "from": n, "to": resize, "keys_moved": len(moved),
            "keys_moved_share": round(len(moved) / len(counts), 6),
            "load_moved_share": round(moved_load / total, 6) if total else 0.0,
            "minimum_share": round(abs(resize - n) / max(resize, n), 6),
        }
    report["ok"] = max_skew is None or skew <= max_skew
    return report


def render(r: dict) -> str:
    scheme = f"{r['scheme']}" + (f" ({r['vnodes']} vnodes per partition)" if r["vnodes"] else "")
    summary = (f"skew {fmt(r['skew'])} (max/mean) across {r['partitions']} partitions, {scheme}, "
               f"{r['keys']} keys")
    if r["max_skew"] is None:
        head = f"RESULT: {summary}"
    elif r["ok"]:
        head = f"PASS: {summary} (limit {r['max_skew']})"
    else:
        head = f"FAIL: {summary} exceeds the limit {r['max_skew']}"
    lines = [head, f"total load {r['total_load']}, mean {r['mean_load']:.1f}, max {r['max_load']}, min {r['min_load']}",
             "partition      keys          load  x mean" + ("  ring share x fair" if r["vnodes"] else "")]
    for p in r["per_partition"]:
        ring = f"  {p['ring_share']:.3f}" if r["vnodes"] else ""
        lines.append(f"{p['partition']:<10} {p['keys']:>8} {p['load']:>13}  {p['ratio_to_mean']:.3f}{ring}")
    lines.append("hottest keys:")
    for k in r["hot_keys"]:
        flag = "  > mean partition load: split this key" if k["exceeds_mean_partition"] else ""
        lines.append(f"  {k['key']:<24} {k['load']:>12} ({k['share'] * 100:.1f}% of total) on {k['partition']}{flag}")
    if r["keys_exceeding_mean_partition"]:
        lines.append(f"{len(r['keys_exceeding_mean_partition'])} key(s) are larger than a mean partition; "
                     "no mapping of whole keys can balance them")
    if "resize" in r:
        z = r["resize"]
        lines.append(f"resize {z['from']} -> {z['to']}: {z['keys_moved']} keys move "
                     f"({z['keys_moved_share'] * 100:.1f}% of keys, {z['load_moved_share'] * 100:.1f}% of load); "
                     f"minimum for an even rebalance {z['minimum_share'] * 100:.1f}%")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv", type=Path, help="CSV with a header; one row per key with its load")
    parser.add_argument("--partitions", type=int, required=True, help="number of partitions N")
    parser.add_argument("--scheme", choices=("hash-mod", "ring"), default="hash-mod", help="partitioning scheme")
    parser.add_argument("--vnodes", type=int, default=64, help="virtual nodes per partition for --scheme ring (default 64)")
    parser.add_argument("--resize", type=int, help="also report keys moved when N changes to this value")
    parser.add_argument("--max-skew", type=float, help="fail when max/mean partition load exceeds this")
    parser.add_argument("--top", type=int, default=5, help="hottest keys to list (default 5)")
    parser.add_argument("--key-column", default="key")
    parser.add_argument("--count-column", default="count")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        for label, value in (("--partitions", args.partitions), ("--resize", args.resize)):
            if value is not None and not 1 <= value <= MAX_PARTITIONS:
                raise InputProblem(f"{label} must be between 1 and {MAX_PARTITIONS}")
        if args.vnodes < 1:
            raise InputProblem("--vnodes must be at least 1")
        biggest = max(args.partitions, args.resize or 0)
        if args.scheme == "ring" and biggest * args.vnodes > MAX_RING_TOKENS:
            raise InputProblem(f"partitions x vnodes must be at most {MAX_RING_TOKENS}")
        if args.max_skew is not None and args.max_skew < 1:
            raise InputProblem("--max-skew must be at least 1.0 (perfect balance)")
        if args.top < 0:
            raise InputProblem("--top must be 0 or more")
        counts = read_counts(args.csv, args.key_column, args.count_column)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    report = analyse(counts, args.scheme, args.partitions, args.vnodes, args.resize, args.max_skew, args.top)
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
