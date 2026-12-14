#!/usr/bin/env python3
"""Compare two heap snapshots and report what grew: per type (JVM, CSV) or per allocation site (Go).

Usage:
    python3 scripts/heap_diff.py BEFORE AFTER [--format auto|jmap|pprof|gcdump|csv] [--top N]
                                 [--max-growth PCT] [--max-type-growth SIZE] [--min-size SIZE] [--json]

Inputs (both files in the same format):
  jmap   output of `jmap -histo:live <pid>` or `jcmd <pid> GC.class_histogram` (JDK 9+ adds a
         "(module)" column; JDK 8 has none):
              num     #instances         #bytes  class name (module)
             -------------------------------------------------------
                1:         26114        6883240  [B (java.base@21.0.13.1)
             Total         64759        8379688
         Class names contain no spaces, so the key is the first token after the byte count and the
         module is ignored. Rows with the same class name (several class loaders) are summed.
  pprof  output of `go tool pprof -top -nodefraction=0 -sample_index=inuse_space BINARY heap.pb.gz`
         (or inuse_objects, alloc_space, alloc_objects). Rows are
              flat  flat%   sum%        cum   cum%  function
         The key is the function (allocation site) with " (inline)" removed; the value is flat.
         Space values carry pprof units B, kB, MB, GB, TB, PB, which are powers of 1024 in pprof's
         measurement package; object values are plain counts. "Type:" must match in both files.
         Without -nodefraction=0, pprof drops small nodes and they look like they appeared or vanished.
  gcdump output of `dotnet-gcdump report FILE.gcdump` (.NET heapstat report):
                   Size (Bytes) Count       Type
                 ============== =====       ====
                  1,603,588,000  22,000,000  System.String
         Numbers may contain thousands separators; the type is the rest of the line.
  csv    header with "type" and "bytes" columns and optionally "count"; '#' lines are comments. Use it
         for Python (tracemalloc statistics), Node (your own export of heap snapshot summaries) or
         anything else you can export.

Output: total before/after, growth, and the top growers by absolute growth (ties by name).
Growth % = (after - before) / before x 100; a key absent before has growth "new".

Gates (without one, the first line is RESULT: and the exit code is 0):
  --max-growth PCT        FAIL when the total grows by more than PCT percent
  --max-type-growth SIZE  FAIL for each key whose value grows by more than SIZE (bytes with optional
                          KiB/MiB/GiB suffix, or a plain count for object profiles)
  --min-size SIZE         ignore keys whose after-value is below SIZE in the top list (noise filter)
Exit codes: 0 RESULT or PASS, 1 a gate failed, 2 invalid input.
Deterministic: standard library only; no clock, randomness or network. Reads the files as text.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import math
import re
import sys
from pathlib import Path

TOOL = "heap-diff"
PPROF_UNITS = {"B": 1, "kB": 1 << 10, "MB": 1 << 20, "GB": 1 << 30, "TB": 1 << 40, "PB": 1 << 50}
SIZE_UNITS = {"": 1, "B": 1, "KiB": 1 << 10, "MiB": 1 << 20, "GiB": 1 << 30}
GCDUMP_ROW = re.compile(r"^\s*([\d,]+)\s+([\d,]+)\s+(\S.*?)\s*$")
JMAP_ROW = re.compile(r"^\s*\d+:\s+(\d+)\s+(\d+)\s+(\S+)")
PPROF_HEADER = re.compile(r"^\s*flat\s+flat%\s+sum%\s+cum\s+cum%\s*$")
PPROF_ROW = re.compile(r"^\s*(-?[\d.]+)([A-Za-z]*)\s+(-?[\d.]+%)\s+(-?[\d.]+%)\s+(-?[\d.]+)([A-Za-z]*)\s+(-?[\d.]+%)\s+(.+?)\s*$")
PPROF_TYPE = re.compile(r"^Type:\s*(\S+)")


class InputProblem(Exception):
    pass


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    except UnicodeDecodeError as exc:
        raise InputProblem(f"{path} is not UTF-8 text (pass the text report, not the binary profile)") from exc


def detect(text: str) -> str:
    if "#instances" in text and "#bytes" in text:
        return "jmap"
    if any(PPROF_HEADER.match(line) for line in text.splitlines()):
        return "pprof"
    if "Size (Bytes)" in text and "Count" in text and "Type" in text:
        return "gcdump"
    first = next((ln for ln in text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")), "")
    if "," in first and "type" in first.lower() and "bytes" in first.lower():
        return "csv"
    raise InputProblem("cannot tell the format; expected jmap -histo, pprof -top, dotnet-gcdump report "
                       "or CSV with type,bytes")


def parse_jmap(text: str, path: Path) -> tuple[dict, str, dict]:
    values: dict[str, int] = {}
    counts: dict[str, int] = {}
    for line in text.splitlines():
        m = JMAP_ROW.match(line)
        if m:
            name = m.group(3)
            counts[name] = counts.get(name, 0) + int(m.group(1))
            values[name] = values.get(name, 0) + int(m.group(2))
    if not values:
        raise InputProblem(f"{path}: no histogram rows like '   1:   26114   6883240  [B'")
    return values, "bytes", counts


def parse_pprof(text: str, path: Path) -> tuple[dict, str, dict]:
    sample_type = None
    values: dict[str, int] = {}
    in_table = False
    for line in text.splitlines():
        t = PPROF_TYPE.match(line)
        if t:
            sample_type = t.group(1)
            continue
        if PPROF_HEADER.match(line):
            in_table = True
            continue
        if not in_table or not line.strip():
            continue
        m = PPROF_ROW.match(line)
        if not m:
            raise InputProblem(f"{path}: cannot read pprof row: {line.strip()!r}")
        number, unit, name = m.group(1), m.group(2), m.group(8)
        name = re.sub(r"\s+\(inline\)$", "", name)
        if unit and unit not in PPROF_UNITS:
            raise InputProblem(f"{path}: unknown pprof unit '{unit}' in {line.strip()!r}")
        value = int(round(float(number) * PPROF_UNITS.get(unit, 1)))
        values[name] = values.get(name, 0) + value
    if sample_type is None:
        raise InputProblem(f"{path}: no 'Type:' line; pass the full `go tool pprof -top` output")
    if not values:
        raise InputProblem(f"{path}: no rows under the 'flat flat% sum% cum cum%' header")
    unit = "objects" if sample_type.endswith("_objects") else "bytes"
    return values, unit, {"__type__": sample_type}


def parse_gcdump(text: str, path: Path) -> tuple[dict, str, dict]:
    values: dict[str, int] = {}
    counts: dict[str, int] = {}
    for line in text.splitlines():
        m = GCDUMP_ROW.match(line)
        if m:
            name = m.group(3)
            values[name] = values.get(name, 0) + int(m.group(1).replace(",", ""))
            counts[name] = counts.get(name, 0) + int(m.group(2).replace(",", ""))
    if not values:
        raise InputProblem(f"{path}: no rows like '  201,096,000   2,010,000  System.Byte[]'")
    return values, "bytes", counts


def parse_csv(text: str, path: Path) -> tuple[dict, str, dict]:
    lines = [ln for ln in text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    reader = csv.DictReader(io.StringIO("\n".join(lines)))
    fields = [f.strip().lower() for f in (reader.fieldnames or [])]
    if "type" not in fields or "bytes" not in fields:
        raise InputProblem(f"{path}: CSV needs 'type' and 'bytes' columns")
    values: dict[str, int] = {}
    counts: dict[str, int] = {}
    for row_no, row in enumerate(reader, 2):
        row = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k is not None}
        name = row.get("type", "")
        if not name:
            raise InputProblem(f"{path}: row {row_no} has no type")
        try:
            size = int(row["bytes"])
            count = int(row["count"]) if row.get("count") else 0
        except ValueError as exc:
            raise InputProblem(f"{path}: row {row_no}: bytes and count must be whole numbers") from exc
        if size < 0 or count < 0:
            raise InputProblem(f"{path}: row {row_no}: negative values")
        values[name] = values.get(name, 0) + size
        counts[name] = counts.get(name, 0) + count
    if not values:
        raise InputProblem(f"{path}: no rows")
    return values, "bytes", counts


PARSERS = {"jmap": parse_jmap, "pprof": parse_pprof, "gcdump": parse_gcdump, "csv": parse_csv}


def parse_threshold(text: str, label: str) -> int:
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([A-Za-z]*)\s*", text)
    if not m or m.group(2) not in SIZE_UNITS:
        raise InputProblem(f"{label}: '{text}' must be a number with an optional B, KiB, MiB or GiB suffix")
    return int(round(float(m.group(1)) * SIZE_UNITS[m.group(2)]))


def human(value: int, unit: str) -> str:
    if unit != "bytes":
        return f"{value:,}"
    sign = "-" if value < 0 else ""
    v = abs(value)
    for suffix, factor in (("GiB", 1 << 30), ("MiB", 1 << 20), ("KiB", 1 << 10)):
        if v >= factor:
            return f"{sign}{v / factor:.2f} {suffix}"
    return f"{sign}{v} B"


def analyse(before: dict, after: dict, unit: str, args, counts_before: dict, counts_after: dict) -> dict:
    keys = sorted(set(before) | set(after))
    rows = []
    for key in keys:
        b, a = before.get(key, 0), after.get(key, 0)
        growth_pct = None if b == 0 else (a - b) / b * 100
        rows.append({"key": key, "before": b, "after": a, "delta": a - b,
                     "growth_pct": None if growth_pct is None else round(growth_pct, 3),
                     "count_before": counts_before.get(key), "count_after": counts_after.get(key)})
    rows.sort(key=lambda r: (-r["delta"], r["key"]))
    total_b, total_a = sum(before.values()), sum(after.values())
    total_pct = None if total_b == 0 else (total_a - total_b) / total_b * 100
    min_size = parse_threshold(args.min_size, "--min-size") if args.min_size else 0
    growers = [r for r in rows if r["delta"] > 0 and r["after"] >= min_size][: args.top]
    shrinkers = sorted([r for r in rows if r["delta"] < 0], key=lambda r: (r["delta"], r["key"]))[:3]
    findings = []
    gated = args.max_growth is not None or args.max_type_growth is not None
    if args.max_growth is not None and total_pct is not None and total_pct > args.max_growth:
        findings.append({"severity": "FAIL", "rule": "total-growth",
                         "message": f"total grew {total_pct:.1f}% ({human(total_a - total_b, unit)}), "
                                    f"limit {args.max_growth:g}%"})
    if args.max_type_growth is not None:
        limit = parse_threshold(args.max_type_growth, "--max-type-growth")
        for r in sorted(rows, key=lambda r: (-r["delta"], r["key"])):
            if r["delta"] > limit:
                findings.append({"severity": "FAIL", "rule": "type-growth",
                                 "message": f"{r['key']} grew {human(r['delta'], unit)} "
                                            f"({human(r['before'], unit)} -> {human(r['after'], unit)}), "
                                            f"limit {human(limit, unit)}"})
    return {
        "schema_version": 1, "tool": TOOL, "ok": not findings, "gated": gated, "unit": unit,
        "total_before": total_b, "total_after": total_a, "total_delta": total_a - total_b,
        "total_growth_pct": None if total_pct is None else round(total_pct, 3),
        "keys_before": len(before), "keys_after": len(after),
        "new_keys": sorted(k for k in after if k not in before),
        "top_growers": growers, "top_shrinkers": shrinkers, "findings": findings,
    }


def render(report: dict, fmt: str, sample_type: str | None) -> str:
    unit = report["unit"]
    verdict = "RESULT" if not report["gated"] else ("PASS" if report["ok"] else "FAIL")
    pct = "n/a" if report["total_growth_pct"] is None else f"{report['total_growth_pct']:+.1f}%"
    kind = f"{fmt} {sample_type}" if sample_type else fmt
    lines = [f"{verdict}: total {human(report['total_before'], unit)} -> {human(report['total_after'], unit)} "
             f"({pct}, {human(report['total_delta'], unit)}) [{kind}]: {len(report['findings'])} fail"]
    lines.append(f"keys: {report['keys_before']} before, {report['keys_after']} after, "
                 f"{len(report['new_keys'])} new")
    lines.append("top growers:")
    if not report["top_growers"]:
        lines.append("  (none)")
    for r in report["top_growers"]:
        growth = "new" if r["growth_pct"] is None else f"{r['growth_pct']:+.1f}%"
        count = ""
        if r["count_before"] is not None and r["count_after"] is not None:
            count = f"  instances {r['count_before']:,} -> {r['count_after']:,}"
        lines.append(f"  {human(r['delta'], unit):>12}  {growth:>9}  {r['key']}{count}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("before", type=Path, help="first snapshot (text report)")
    parser.add_argument("after", type=Path, help="later snapshot, same format")
    parser.add_argument("--format", choices=["auto", "jmap", "pprof", "gcdump", "csv"], default="auto")
    parser.add_argument("--top", type=int, default=10, help="growers to list (default 10)")
    parser.add_argument("--max-growth", type=float, help="gate: maximum total growth in percent")
    parser.add_argument("--max-type-growth", help="gate: maximum growth of one key (e.g. 5MiB, or a count)")
    parser.add_argument("--min-size", help="hide growers smaller than this after-value (e.g. 64KiB)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.top < 1:
            raise InputProblem("--top must be at least 1")
        if args.max_growth is not None and (math.isnan(args.max_growth) or args.max_growth < 0):
            raise InputProblem("--max-growth must be >= 0")
        text_b, text_a = read(args.before), read(args.after)
        fmt_b = args.format if args.format != "auto" else detect(text_b)
        fmt_a = args.format if args.format != "auto" else detect(text_a)
        if fmt_b != fmt_a:
            raise InputProblem(f"snapshots are in different formats ({fmt_b} vs {fmt_a})")
        before, unit_b, meta_b = PARSERS[fmt_b](text_b, args.before)
        after, unit_a, meta_a = PARSERS[fmt_a](text_a, args.after)
        sample_type = None
        if fmt_b == "pprof":
            if meta_b["__type__"] != meta_a["__type__"]:
                raise InputProblem(f"pprof sample types differ ({meta_b['__type__']} vs {meta_a['__type__']}); "
                                   "use the same -sample_index for both")
            sample_type = meta_b["__type__"]
            meta_b, meta_a = {}, {}
        report = analyse(before, after, unit_b, args, meta_b, meta_a)
        report["format"] = fmt_b
        report["sample_type"] = sample_type
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report, fmt_b, sample_type))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
