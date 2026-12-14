#!/usr/bin/env python3
"""Check that a runtime's heap limit plus its other memory fits a container memory limit with headroom.

Usage:
    python3 scripts/mem_budget.py BUDGET.yaml [--min-headroom FRACTION] [--json]

Input (YAML or JSON):

    name: orders-api
    container_limit: 1Gi        # Kubernetes quantity: plain bytes, k/K M G T (powers of 1000) or
                                # Ki Mi Gi Ti (powers of 1024)
    runtime: jvm                # jvm | go | node | dotnet | other
    jvm_options: "-XX:MaxRAMPercentage=60 -Xss1m -XX:MaxMetaspaceSize=160m -XX:ReservedCodeCacheSize=96m"
    threads: 220                # jvm: live threads at peak (thread stacks = threads x -Xss)
    env: {}                     # go: GOMEMLIMIT; dotnet: DOTNET_GCHeapHardLimit / DOTNET_GCHeapHardLimitPercent;
                                # node: NODE_OPTIONS (read like node_options)
    node_options: ""            # node: e.g. "--max-old-space-size=768"
    heap: 512Mi                 # other: the heap ceiling you enforce some other way
    overhead:                   # memory outside the runtime's limit, measured (Kubernetes quantities)
      - {name: direct buffers, size: 64Mi}
    min_headroom: 0.10          # optional; --min-headroom overrides it

What each runtime's limit covers (and what you must declare under overhead):
  jvm     heap = -Xmx / -XX:MaxHeapSize; otherwise -XX:MaxRAMPercentage (default 25) of
          min(container limit, -XX:MaxRAM). Sizes take k/K, m/M, g/G (powers of 1024) or bytes;
          the last occurrence of an option is used. The tool also counts, from the options:
            metaspace     -XX:MaxMetaspaceSize (unlimited by default: WARN, declare it)
            code cache    -XX:ReservedCodeCacheSize (default 240 MB, 48 MB with -XX:-TieredCompilation;
                          counted at its maximum)
            thread stacks threads x -Xss (default 1024 KB on Linux x64; WARN when threads is missing)
            direct memory -XX:MaxDirectMemorySize (0 by default = the JVM chooses: WARN, set it)
          GC structures, class data sharing, JNI and malloc arenas are not modelled: declare them.
          The JVM rounds the heap up to its alignment (a few MiB), so the real heap can be slightly larger.
          Small heaps: the java docs say -XX:MinRAMPercentage applies to small heaps (about 125 MB). On
          OpenJDK 21 (measured with -XX:+PrintFlagsFinal) a 300 MiB limit gives a 126 MiB heap at any
          MaxRAMPercentage, and a 200 MiB limit gives 100 MiB even at MaxRAMPercentage=75. So a
          percentage-derived heap is FAIL implicit-heap when the limit is <= 256 MiB or the percentage
          gives less than 128 MiB: set -Xmx there.
  go      GOMEMLIMIT (whole bytes with optional B, KiB, MiB, GiB, TiB; Go 1.24 rejects "400MB" and
          "1.5GiB" as malformed) covers memory mapped, managed and not
          released by the Go runtime; it excludes the binary, C (cgo) allocations and syscall.Mmap, so
          declare those. It is a soft limit. Missing GOMEMLIMIT is FAIL no-runtime-limit.
  node    --max-old-space-size=MiB limits V8's old space only. New space (--max-semi-space-size),
          Buffers/ArrayBuffers, code and native addons are outside it: declare them. Missing flag is
          FAIL no-runtime-limit (the default depends on the host, not the container budget).
  dotnet  DOTNET_GCHeapHardLimit (hexadecimal bytes) caps GC heap plus GC bookkeeping; otherwise
          DOTNET_GCHeapHardLimitPercent (hexadecimal percent) of the container limit; otherwise the
          documented container default: the larger of 20 MB (taken as 20 MiB) and 75% of the limit.
  other   heap is the declared ceiling.

Rules:
  FAIL over-limit        runtime limit + modelled extras + overhead > container limit (OOM kill)
  FAIL headroom          free share of the container limit < min_headroom (default 0.10, a policy)
  FAIL no-runtime-limit  go or node without a heap limit: the budget cannot be proven
  FAIL implicit-heap     jvm heap from a percentage where small-memory ergonomics apply (see above)
  WARN metaspace / direct-memory / threads / no-overhead   see above
Exit codes: 0 pass, 1 a FAIL rule fired, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import re
import shlex
import sys
from pathlib import Path

TOOL = "mem-budget"
MIB = 1 << 20
DEFAULT_HEADROOM = 0.10
JVM_DEFAULT_MAX_RAM_PCT = 25.0
JVM_DEFAULT_CODE_CACHE = 240 * MIB
JVM_DEFAULT_CODE_CACHE_NO_TIERED = 48 * MIB
JVM_DEFAULT_XSS = 1024 * 1024
JVM_DEFAULT_MAX_RAM = 128 * (1 << 30)
JVM_SMALL_LIMIT = 256 * MIB      # measured on OpenJDK 21: MinRAMPercentage territory
JVM_SMALL_HEAP = 128 * MIB       # measured on OpenJDK 21: ergonomics keep a ~126 MiB minimum heap
DOTNET_DEFAULT_PCT = 75
DOTNET_MIN_HEAP = 20 * MIB

K8S_SUFFIX = {"": 1, "k": 10**3, "K": 10**3, "M": 10**6, "G": 10**9, "T": 10**12, "P": 10**15, "E": 10**18,
              "Ki": 2**10, "Mi": 2**20, "Gi": 2**30, "Ti": 2**40, "Pi": 2**50, "Ei": 2**60}
JVM_SUFFIX = {"": 1, "k": 2**10, "K": 2**10, "m": 2**20, "M": 2**20, "g": 2**30, "G": 2**30}
GO_SUFFIX = {"": 1, "B": 1, "KiB": 2**10, "MiB": 2**20, "GiB": 2**30, "TiB": 2**40}


class InputProblem(Exception):
    pass


def parse_size(text, table: dict, label: str) -> int:
    whole = table is not K8S_SUFFIX  # JVM options and GOMEMLIMIT: whole numbers only
    if isinstance(text, bool):
        raise InputProblem(f"{label}: {text!r} is not a size")
    if isinstance(text, int):
        text = str(text)
    if not isinstance(text, str):
        raise InputProblem(f"{label}: {text!r} is not a size")
    number = r"\d+" if whole else r"\d+(?:\.\d+)?"
    m = re.fullmatch(r"\s*(" + number + r")\s*([A-Za-z]*)\s*", text)
    if not m or m.group(2) not in table:
        units = ", ".join(sorted(k for k in table if k)) or "none"
        kind = "whole number" if whole else "number"
        raise InputProblem(f"{label}: '{text}' is not a size ({kind} with optional unit: {units})")
    value = float(m.group(1)) * table[m.group(2)]
    return int(round(value))


def mib(value: int) -> str:
    return f"{value / MIB:.1f} MiB"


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
        raise InputProblem("the file must contain a mapping")
    return data


def jvm_options(text: str) -> dict:
    opts: dict[str, str] = {}
    flags: set[str] = set()
    for token in shlex.split(text or ""):
        for prefix, key in (("-Xmx", "Xmx"), ("-Xss", "Xss")):
            if token.startswith(prefix) and len(token) > len(prefix):
                opts[key] = token[len(prefix):]
                break
        else:
            m = re.fullmatch(r"-XX:(\w+)=(.+)", token)
            if m:
                name = "Xmx" if m.group(1) == "MaxHeapSize" else m.group(1)
                opts[name] = m.group(2)
            elif re.fullmatch(r"-XX:[+-]\w+", token):
                flags.add(token)
    return {"opts": opts, "flags": flags}


def jvm_components(data: dict, limit: int, add) -> tuple[int, list[dict]]:
    parsed = jvm_options(data.get("jvm_options", ""))
    opts, flags = parsed["opts"], parsed["flags"]
    items = []
    if "Xmx" in opts:
        heap = parse_size(opts["Xmx"], JVM_SUFFIX, "-Xmx")
        how = f"-Xmx {opts['Xmx']}"
    else:
        try:
            pct = float(opts.get("MaxRAMPercentage", JVM_DEFAULT_MAX_RAM_PCT))
        except ValueError as exc:
            raise InputProblem("-XX:MaxRAMPercentage must be a number") from exc
        if not 0 < pct <= 100:
            raise InputProblem("-XX:MaxRAMPercentage must be in (0, 100]")
        max_ram = parse_size(opts["MaxRAM"], JVM_SUFFIX, "-XX:MaxRAM") if "MaxRAM" in opts else JVM_DEFAULT_MAX_RAM
        base = min(limit, max_ram)
        heap = int(base * pct / 100)
        how = f"MaxRAMPercentage {pct:g}% of {mib(base)}" + ("" if "MaxRAMPercentage" in opts else " (default 25%)")
        if base <= JVM_SMALL_LIMIT or heap < JVM_SMALL_HEAP:
            add("FAIL", "implicit-heap", f"heap derived from a percentage of {mib(base)} ({mib(heap)}): for small "
                                         "memory the JVM applies a minimum heap or -XX:MinRAMPercentage instead, so "
                                         "the real heap differs; set -Xmx explicitly")
    items.append({"name": "java heap", "bytes": heap, "source": how})
    if "MaxMetaspaceSize" in opts:
        items.append({"name": "metaspace", "bytes": parse_size(opts["MaxMetaspaceSize"], JVM_SUFFIX,
                                                                "-XX:MaxMetaspaceSize"), "source": "-XX:MaxMetaspaceSize"})
    else:
        add("WARN", "metaspace", "-XX:MaxMetaspaceSize not set: metaspace is unlimited by default; set it or "
                                 "declare its measured size under overhead")
    if "ReservedCodeCacheSize" in opts:
        items.append({"name": "code cache", "bytes": parse_size(opts["ReservedCodeCacheSize"], JVM_SUFFIX,
                                                                 "-XX:ReservedCodeCacheSize"),
                      "source": "-XX:ReservedCodeCacheSize"})
    else:
        no_tiered = "-XX:-TieredCompilation" in flags
        items.append({"name": "code cache", "bytes": JVM_DEFAULT_CODE_CACHE_NO_TIERED if no_tiered else JVM_DEFAULT_CODE_CACHE,
                      "source": "default maximum " + ("48 MB (-TieredCompilation)" if no_tiered else "240 MB")})
    xss = parse_size(opts["Xss"], JVM_SUFFIX, "-Xss") if "Xss" in opts else JVM_DEFAULT_XSS
    threads = data.get("threads")
    if threads is None:
        add("WARN", "threads", "threads not given: thread stacks (threads x -Xss) are not counted")
    else:
        if isinstance(threads, bool) or not isinstance(threads, int) or threads < 1:
            raise InputProblem("threads must be a whole number >= 1")
        items.append({"name": "thread stacks", "bytes": threads * xss,
                      "source": f"{threads} threads x {opts.get('Xss', '1024k (default)')}"})
    if "MaxDirectMemorySize" in opts:
        direct = parse_size(opts["MaxDirectMemorySize"], JVM_SUFFIX, "-XX:MaxDirectMemorySize")
        if direct > 0:
            items.append({"name": "direct buffers", "bytes": direct, "source": "-XX:MaxDirectMemorySize"})
        else:
            add("WARN", "direct-memory", "-XX:MaxDirectMemorySize=0 lets the JVM choose; set an explicit size")
    else:
        add("WARN", "direct-memory", "-XX:MaxDirectMemorySize not set: the JVM chooses the NIO direct-buffer "
                                     "limit; set it or declare direct buffers under overhead")
    return heap, items


def node_components(data: dict, add) -> list[dict]:
    env = data.get("env") or {}
    text = " ".join(str(x) for x in (env.get("NODE_OPTIONS", ""), data.get("node_options", "")) if x)
    value = None
    for token in shlex.split(text):
        m = re.fullmatch(r"--max-old-space-size=(\S+)", token)
        if m:
            value = m.group(1)
    if value is None:
        add("FAIL", "no-runtime-limit", "node without --max-old-space-size: V8 picks a heap limit from the host, "
                                        "so the budget cannot be proven; set it in node_options or NODE_OPTIONS")
        return []
    if not re.fullmatch(r"\d+", value):
        raise InputProblem(f"--max-old-space-size takes whole MiB, got '{value}'")
    return [{"name": "v8 old space", "bytes": int(value) * MIB, "source": f"--max-old-space-size={value}"}]


def go_components(data: dict, add) -> list[dict]:
    env = data.get("env") or {}
    if "GOMEMLIMIT" not in env:
        add("FAIL", "no-runtime-limit", "go without GOMEMLIMIT: the runtime has no memory target, so the budget "
                                        "cannot be proven; set GOMEMLIMIT below the container limit")
        return []
    raw = str(env["GOMEMLIMIT"])
    return [{"name": "go runtime (GOMEMLIMIT)", "bytes": parse_size(raw, GO_SUFFIX, "GOMEMLIMIT"),
             "source": f"GOMEMLIMIT={raw} (soft limit)"}]


def hex_value(raw, label: str) -> int:
    text = str(raw).strip()
    if not re.fullmatch(r"(0[xX])?[0-9a-fA-F]+", text):
        raise InputProblem(f"{label} must be hexadecimal (with or without 0x), got '{text}'")
    return int(text, 16)


def dotnet_components(data: dict, limit: int) -> list[dict]:
    env = data.get("env") or {}
    if "DOTNET_GCHeapHardLimit" in env:
        value = hex_value(env["DOTNET_GCHeapHardLimit"], "DOTNET_GCHeapHardLimit")
        return [{"name": "gc heap hard limit", "bytes": value,
                 "source": f"DOTNET_GCHeapHardLimit={env['DOTNET_GCHeapHardLimit']} (hex)"}]
    if "DOTNET_GCHeapHardLimitPercent" in env:
        pct = hex_value(env["DOTNET_GCHeapHardLimitPercent"], "DOTNET_GCHeapHardLimitPercent")
        if not 0 < pct <= 100:
            raise InputProblem("DOTNET_GCHeapHardLimitPercent must be 1..100 (hex 1..64)")
        return [{"name": "gc heap hard limit", "bytes": limit * pct // 100,
                 "source": f"DOTNET_GCHeapHardLimitPercent={env['DOTNET_GCHeapHardLimitPercent']} (hex) = {pct}%"}]
    value = max(DOTNET_MIN_HEAP, limit * DOTNET_DEFAULT_PCT // 100)
    return [{"name": "gc heap hard limit", "bytes": value, "source": "container default: max(20 MB, 75% of limit)"}]


def analyse(data: dict, min_headroom_flag: float | None) -> dict:
    findings = []

    def add(severity: str, rule: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "message": message})

    if "container_limit" not in data:
        raise InputProblem("container_limit is required (for example 1Gi)")
    limit = parse_size(data["container_limit"], K8S_SUFFIX, "container_limit")
    if limit <= 0:
        raise InputProblem("container_limit must be > 0")
    runtime = data.get("runtime")
    if runtime not in ("jvm", "go", "node", "dotnet", "other"):
        raise InputProblem("runtime must be one of jvm, go, node, dotnet, other")
    headroom_req = min_headroom_flag if min_headroom_flag is not None else data.get("min_headroom", DEFAULT_HEADROOM)
    if isinstance(headroom_req, bool) or not isinstance(headroom_req, (int, float)) or not 0 <= headroom_req < 1:
        raise InputProblem("min_headroom must be a fraction in [0, 1)")

    if runtime == "jvm":
        _, items = jvm_components(data, limit, add)
    elif runtime == "go":
        items = go_components(data, add)
    elif runtime == "node":
        items = node_components(data, add)
    elif runtime == "dotnet":
        items = dotnet_components(data, limit)
    else:
        if "heap" not in data:
            raise InputProblem("runtime other needs heap (the ceiling you enforce)")
        items = [{"name": "heap", "bytes": parse_size(data["heap"], K8S_SUFFIX, "heap"), "source": "declared"}]

    raw_overhead = data.get("overhead") or []
    if not isinstance(raw_overhead, list):
        raise InputProblem("overhead must be a list of {name, size}")
    overhead = []
    for i, raw in enumerate(raw_overhead, 1):
        if not isinstance(raw, dict) or not isinstance(raw.get("name"), str) or "size" not in raw:
            raise InputProblem(f"overhead[{i}] needs name and size")
        overhead.append({"name": raw["name"], "bytes": parse_size(raw["size"], K8S_SUFFIX, f"overhead[{i}].size"),
                         "source": "declared"})
    if not overhead:
        add("WARN", "no-overhead", "no overhead declared: native memory outside the runtime limit (native libraries, "
                                   "buffers, the binary, monitoring agents) is counted as zero")

    components = items + overhead
    total = sum(c["bytes"] for c in components)
    free = limit - total
    free_share = free / limit
    if total > limit:
        add("FAIL", "over-limit", f"budget {mib(total)} exceeds the container limit {mib(limit)} by {mib(-free)}: "
                                  "the container is OOM-killed before the runtime limit is reached")
    elif free_share < headroom_req:
        add("FAIL", "headroom", f"only {free_share:.1%} of the limit is free ({mib(free)}); need at least "
                                f"{headroom_req:.0%} for allocator fragmentation, memory not modelled here, and spikes")
    severity_rank = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (severity_rank[f["severity"]], f["rule"], f["message"]))
    return {
        "schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
        "name": str(data.get("name") or runtime), "runtime": runtime, "container_limit_bytes": limit,
        "components": components, "total_bytes": total, "free_bytes": free, "free_share": round(free_share, 6),
        "min_headroom": headroom_req, "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {report['name']} ({report['runtime']}): {mib(report['total_bytes'])} of "
             f"{mib(report['container_limit_bytes'])}, {report['free_share']:.1%} free "
             f"(need {report['min_headroom']:.0%}): {fails} fail, {warns} warn",
             "component                                    size  source"]
    for c in report["components"]:
        lines.append(f"{c['name']:<36} {mib(c['bytes']):>12}  {c['source']}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("budget", type=Path, help="YAML or JSON memory budget")
    parser.add_argument("--min-headroom", type=float, help="free share of the limit to require (default 0.10)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        report = analyse(load(args.budget), args.min_headroom)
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
