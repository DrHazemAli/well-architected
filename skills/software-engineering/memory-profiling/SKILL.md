---
name: memory-profiling
description: >-
  Finds and fixes memory problems in JVM, .NET, Go, Node.js and Python services: telling a leak
  from a high but stable working set, comparing heap snapshots to find what grows, attributing
  RSS to heap versus native memory, and sizing heap limits so the runtime fits its container,
  with deterministic tools that diff jmap, pprof, dotnet-gcdump and CSV heap reports and check a
  container memory budget (-Xmx/MaxRAMPercentage, GOMEMLIMIT, --max-old-space-size,
  GCHeapHardLimit). Use when the user sees memory growing, OOMKilled pods, exit code 137,
  OutOfMemoryError, "heap out of memory", a memory leak, high RSS, GC thrashing, or asks how to
  set -Xmx, GOMEMLIMIT or Node heap size for a container.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "memory, memory leak, heap, profiling, jvm, gomemlimit, node heap, dotnet gc, tracemalloc, oomkilled, container memory"
---

# Memory Profiling

A container killed for memory rarely says why: the heap may be leaking, the heap limit may be set
higher than the container allows, or native memory outside the heap may be growing. Good memory
work separates those three cases with measurements, finds the growing type or allocation site by
comparing snapshots taken under the same load, fixes the owner that keeps references alive, and
sets the runtime's limits from an explicit budget that leaves headroom inside the container.

## When to use

- Memory climbs over hours or days, or pods restart with `OOMKilled` / exit code 137.
- An `OutOfMemoryError`, "JavaScript heap out of memory", or a GC that runs constantly.
- Choosing `-Xmx` or `-XX:MaxRAMPercentage`, `GOMEMLIMIT`, `--max-old-space-size` or
  `GCHeapHardLimit` for a container.
- RSS is much larger than the heap and nobody knows where the rest goes.
- Reviewing caches, listeners, pools or session stores for unbounded growth.

## When not to use

- CPU time or latency regressions: use `performance-engineering`.
- Pool and thread limits (each thread also costs a stack): use `concurrency`.
- How many instances the fleet needs: use `capacity-planning`.
- Container requests, limits and eviction settings: use `kubernetes-workloads`.
- Cache design and eviction policy choices: use `caching-strategies`.

## Core principles

1. **Classify before you fix.** A leak grows without bound under steady load; a large working set
   plateaus; native growth shows in RSS but not in the heap. Each has a different fix.
2. **Compare, do not stare.** One heap snapshot shows what is big; two snapshots under the same
   load show what grows. Growth in your own types' instance counts is the lead; `byte[]` and
   `String` growth is usually a symptom.
3. **Measure live objects.** Use reports taken after a full GC (`jmap -histo:live`,
   `GC.class_histogram`, `dotnet-gcdump`, `inuse_space`), or garbage waiting for collection looks
   like a leak.
4. **Find the owner, not the allocation.** The fix is the reference that keeps objects alive (a
   static map, a listener, a cache without eviction, a closure), found from the retention path.
5. **Budget the whole process.** Heap limit + off-heap (metaspace, stacks, buffers, code, native
   libraries) + headroom must fit the container limit, or the kernel kills the process before the
   runtime can react.
6. **Bound every long-lived collection.** Caches need size or time limits; registries need
   removal; queues need a maximum.
7. **Profile in production-like conditions.** Same build, same traffic shape, same data volume;
   many leaks appear only with real key cardinality.

## Workflow

1. **Classify.** Plot RSS and heap-used after GC over at least a few hours of steady load. Rising
   heap after GC → leak or growing working set; flat heap with rising RSS → native or off-heap;
   sawtooth that resets → normal GC behaviour.
2. **Check the budget.** Write the container limit, runtime settings and measured off-heap memory
   into a file like `assets/examples/jvm-container-ok.yaml` and run
   `python3 scripts/mem_budget.py budget.yaml`. Fix `over-limit`, `headroom` and
   `no-runtime-limit` first: many "leaks" are limits that never fit the container.
3. **Take two snapshots under the same load**, minutes to hours apart (commands per runtime in
   `references/runtime-tools.md`): `jcmd <pid> GC.class_histogram` or `jmap -histo:live <pid>`;
   `go tool pprof -top -nodefraction=0 -sample_index=inuse_space`; `dotnet-gcdump report`;
   tracemalloc statistics exported to CSV.
4. **Diff them.** `python3 scripts/heap_diff.py before.txt after.txt`. Read the top growers;
   prefer your own types and allocation sites whose counts grow with time or requests.
5. **Find the retention path.** Open a full heap dump (or heap snapshot) in an analyser and follow
   the growing type's path to a GC root: the field or collection that holds it.
6. **Fix and bound.** Remove the reference, add eviction or size limits, unregister listeners,
   close resources; add a test that runs the operation many times and asserts bounded growth.
7. **Gate it.** In a soak test, take snapshots at the start and end and run `heap_diff.py` with
   `--max-growth` and `--max-type-growth`; keep `mem_budget.py` in CI next to the deployment file.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Heap after GC rises steadily under constant load | Two live-object snapshots and `heap_diff.py` | Shows which type or allocation site grows |
| RSS rises but the heap does not | Native memory tools (JVM Native Memory Tracking, `process.memoryUsage().external`, cgo/malloc profilers) | The growth is outside the managed heap |
| JVM in a container | `-XX:MaxRAMPercentage` or `-Xmx` from a budget, plus `MaxMetaspaceSize` and `MaxDirectMemorySize` | The heap is only part of the JVM's memory |
| Go in a container | `GOMEMLIMIT` below the limit minus non-Go memory | The GC then works harder before the kernel kills the process |
| Node in a container | `--max-old-space-size` below the limit minus new space, buffers and native memory | The flag limits only V8's old space |
| .NET in a container | The default hard limit (75% of the container limit) or an explicit `GCHeapHardLimit` | Leaves room for native memory and the runtime |
| A cache keeps growing | Size- or time-bounded cache with metrics | An unbounded cache is a leak with a good name |
| Snapshot collection pauses the service | Collect on one instance taken out of rotation | Live-object reports run a full GC |

## Examples

### Find the growing type (JVM histograms)

```text
$ python3 scripts/heap_diff.py assets/examples/jmap-histo-before.txt assets/examples/jmap-histo-after.txt --top 5
RESULT: total 11.88 MiB -> 33.46 MiB (+181.8%, 21.59 MiB) [jmap]: 0 fail
keys: 20 before, 20 after, 0 new
top growers:
     20.29 MiB    +193.6%  [B  instances 23,090 -> 53,090
    468.75 KiB    +111.0%  java.lang.String  instances 18,012 -> 38,012
    312.50 KiB    +166.0%  java.util.HashMap$Node  instances 6,025 -> 16,025
    234.38 KiB    +200.0%  OrdersApp$Session  instances 5,000 -> 15,000
    212.71 KiB    +169.4%  [Ljdk.internal.vm.FillerElement;  instances 606 -> 779
```

`byte[]` is the biggest grower, but `OrdersApp$Session` is the lead: its count tripled with
traffic, and each session holds a `byte[]` and sits in a `HashMap` that nothing evicts. Both
files are real `jmap -histo:live` output from JDK 21 (top 20 rows kept). The bounded version
(`jmap-histo-steady-*.txt`) passes `--max-growth 10 --max-type-growth 5MiB`.

### Go allocation sites and a .NET heap report

```text
$ python3 scripts/heap_diff.py assets/examples/pprof-inuse-before.txt assets/examples/pprof-inuse-after.txt --max-growth 25
FAIL: total 6.52 MiB -> 10.01 MiB (+53.4%, 3.49 MiB) [pprof inuse_space]: 1 fail
keys: 13 before, 17 after, 4 new
top growers:
      3.99 MiB     +88.3%  main.(*sessionStore).put
    512.10 KiB        new  fmt.init.func1
[FAIL] total-growth: total grew 53.4% (3.49 MiB), limit 25%
```

For .NET, `dotnet-gcdump report` output diffs the same way
(`assets/examples/gcdump-report-*.txt`); for Python, export tracemalloc statistics as
`type,count,bytes` CSV (`assets/examples/tracemalloc-*.csv`).

### Check the container budget

```text
$ python3 scripts/mem_budget.py assets/examples/jvm-container-oom.yaml
FAIL: orders-api (jvm): 1259.2 MiB of 1024.0 MiB, -23.0% free (need 10%): 1 fail, 3 warn
component                                    size  source
java heap                               819.2 MiB  MaxRAMPercentage 80% of 1024.0 MiB
code cache                              240.0 MiB  default maximum 240 MB
thread stacks                           200.0 MiB  200 threads x 1024k (default)
[FAIL] over-limit: budget 1259.2 MiB exceeds the container limit 1024.0 MiB by 235.2 MiB: the container is OOM-killed before the runtime limit is reached
...
```

`-XX:MaxRAMPercentage=80` looks safe, but heap, code cache and 200 thread stacks already exceed
the limit before metaspace and direct buffers. `jvm-container-ok.yaml` budgets every pool.

### Export tracemalloc statistics for the diff (Python)

```python
import csv
import tracemalloc

def write_snapshot_csv(snapshot: tracemalloc.Snapshot, path: str, limit: int = 20) -> None:
    """Write the top allocation sites as type,count,bytes for heap_diff.py."""
    stats = snapshot.statistics("lineno")[:limit]
    with open(path, "w", newline="") as fh:
        out = csv.writer(fh)
        out.writerow(["type", "count", "bytes"])
        for stat in stats:
            frame = stat.traceback[0]
            out.writerow([f"{frame.filename.rsplit('/', 1)[-1]}:{frame.lineno}", stat.count, stat.size])

tracemalloc.start()
# ... run the workload, then: write_snapshot_csv(tracemalloc.take_snapshot(), "before.csv")
```

### Watch heap versus RSS (TypeScript, Node)

```typescript
import { writeHeapSnapshot } from "node:v8";

const mib = (bytes: number): string => `${(bytes / 1048576).toFixed(1)} MiB`;

// Log the memory split every interval: heap growth and RSS growth point at different causes.
export function watchMemory(intervalMs = 60_000): NodeJS.Timeout {
  return setInterval(() => {
    const m = process.memoryUsage();
    console.log(`rss ${mib(m.rss)} heapUsed ${mib(m.heapUsed)} heapTotal ${mib(m.heapTotal)} ` +
      `external ${mib(m.external)} arrayBuffers ${mib(m.arrayBuffers)}`);
  }, intervalMs).unref();
}

// Take a heap snapshot on demand (load two of them into DevTools' Comparison view).
process.on("SIGUSR2", () => console.log("heap snapshot written to", writeHeapSnapshot()));
```

## Patterns and anti-patterns

```text
✅ Do: compare two live-object snapshots taken under the same load.
❌ Don't: open one heap dump and guess from the biggest type.

✅ Do: a cache with a maximum size or expiry, and metrics for its size.
❌ Don't: a static Map keyed by user, session or request id with no eviction.

✅ Do: heap limit = container limit - off-heap - headroom, checked with mem_budget.py.
❌ Don't: -XX:MaxRAMPercentage=90 or --max-old-space-size equal to the container limit.

✅ Do: unregister listeners and callbacks in the same scope that registered them.
❌ Don't: subscribe per request to a long-lived emitter; every closure stays reachable.

✅ Do: set GOMEMLIMIT below the container limit minus cgo and other non-Go memory.
❌ Don't: rely on GOGC alone in a container; nothing ties the GC to the limit.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `heap-diff` | `python3 scripts/heap_diff.py BEFORE AFTER [--format auto\|jmap\|pprof\|gcdump\|csv] [--top N] [--max-growth PCT] [--max-type-growth SIZE] [--min-size SIZE] [--json]` | Which types or allocation sites grew between two reports, by how much, and whether growth exceeds the gates | That the snapshots were taken under the same load and after GC; the retention path; growth below a report's row cut-off (`jmap \| head`, pprof node fraction) |
| `mem-budget` | `python3 scripts/mem_budget.py BUDGET.yaml [--min-headroom F] [--json]` | Runtime heap limit + modelled JVM pools + declared off-heap fits the container limit with headroom; Go and Node have an explicit heap limit; a JVM heap is not left to small-memory ergonomics | Actual native usage (measure it); allocator fragmentation; memory of other containers in the pod |

Exit codes: 0 pass (`heap_diff.py` prints `RESULT:` without a gate), 1 a gate or rule failed,
2 invalid input. Both read text only; they never attach to a process.

## Checklist

- [ ] Heap-after-GC and RSS are graphed per instance, so leak, working set and native growth can be told apart.
- [ ] `mem_budget.py` passes for every deployment, with measured off-heap memory declared.
- [ ] Go services set `GOMEMLIMIT`; Node services set `--max-old-space-size`; JVMs set heap, metaspace and direct-memory limits.
- [ ] A soak test compares start and end snapshots with `heap_diff.py` gates.
- [ ] Every long-lived cache, map and registry has a bound and a size metric.
- [ ] Snapshots are taken on an instance out of rotation, or the pause is accepted.
- [ ] The leak fix has a test that repeats the operation and asserts bounded growth.

## Sharp edges

- **Live reports pause the process** — `jmap -histo:live`, `GC.class_histogram` and
  `dotnet-gcdump collect` walk the whole heap and collect garbage first (`dotnet-gcdump` documents
  a gen 2 collection); on a large heap that is a long pause. Take the instance out of rotation.
- **Heap snapshots need memory** — writing a V8 heap snapshot raised RSS from 122 MiB to 510 MiB
  in a small test run; in a tight container the snapshot itself can trigger the OOM kill.
- **pprof hides small nodes** — without `-nodefraction=0`, rows below the cut-off disappear and
  reappear between reports. Go heap profiles are sampled, so small values are estimates.
- **Truncated histograms** — `jmap ... | head` drops the long tail; totals in the diff then cover
  only the rows kept.
- **jmap is unsupported** — the JDK documents `jmap` as experimental and unsupported; prefer
  `jcmd <pid> GC.class_histogram`, which prints the same table.
- **GOMEMLIMIT is soft** — the Go GC tries to stay under it but can exceed it; it does not cover
  cgo allocations, the binary or `syscall.Mmap`.
- **Percentages in small containers** — for small memory the JVM does not use
  `MaxRAMPercentage` as written: on OpenJDK 21 a 384 MiB limit gives a 126 MiB heap with the
  default 25%, and a 200 MiB limit gives 100 MiB even at 75%. `mem_budget.py` fails these as
  `implicit-heap`; set `-Xmx` explicitly.

## Related skills

- `performance-engineering` — measurement discipline and allocation-heavy hot paths.
- `concurrency` — thread counts that drive stack memory, and bounded queues.
- `capacity-planning` — memory per instance as a capacity limit.
- `caching-strategies` — bounded caches and eviction.
- `kubernetes-workloads` — memory requests, limits and OOM behaviour.
- `observability-engineering` — runtime memory metrics and dashboards.

## Reference files

| File | Read it when |
|---|---|
| [references/runtime-tools.md](references/runtime-tools.md) | You need the snapshot, dump and limit commands for a specific runtime |
| [assets/examples/jvm-container-ok.yaml](assets/examples/jvm-container-ok.yaml) | You write a budget file for `mem_budget.py` |

## Sources

- [Oracle, The java Command (JDK 17)](https://docs.oracle.com/en/java/javase/17/docs/specs/man/java.html) — `-Xmx`, `-XX:MaxRAMPercentage` (default 25), `-XX:MaxRAM`, `-XX:MaxMetaspaceSize` (unlimited by default), code cache 240 MB default, `-Xss` 1024 KB on Linux x64, `-XX:MaxDirectMemorySize`.
- [Go, runtime/debug SetMemoryLimit (source documentation)](https://go.googlesource.com/go/+/HEAD/src/runtime/debug/garbage.go?autodive=0) — GOMEMLIMIT units, what the soft limit covers and what it excludes (binary, C allocations, syscall.Mmap).
- [Node.js, Understanding and tuning memory](https://nodejs.org/learn/diagnostics/memory/understanding-and-tuning-memory) — `--max-old-space-size` limits old space, `--max-semi-space-size` new space, `process.memoryUsage()` fields.
- [Microsoft, Runtime configuration options for garbage collection](https://learn.microsoft.com/dotnet/core/runtime-config/garbage-collector) — heap hard limit, hexadecimal environment values, container default of max(20 MB, 75%).
- [Oracle, Java SE Troubleshooting Guide: jmap](https://docs.oracle.com/javase/8/docs/technotes/guides/troubleshoot/tooldescr014.html) — the `jmap -histo` table layout (#instances, #bytes, class name, Total).
