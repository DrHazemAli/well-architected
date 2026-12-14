# Runtime memory tools

Commands to classify memory growth, take comparable snapshots, and set limits, per runtime.
Every command below was run or is quoted from the runtime's documentation; check the flags
against your runtime version before you script them.

## Classify first

| Signal | Leak in the managed heap | Large but stable working set | Native / off-heap growth |
|---|---|---|---|
| Heap used after GC | Rises under steady load | Rises, then plateaus | Flat |
| RSS | Rises with the heap | Plateaus | Rises |
| Snapshot diff | One or a few types or sites grow with time | Little growth once warm | Nothing in the heap explains RSS |
| Fix | Find and cut the retaining reference | Raise the limit or shrink the data (cache bounds) | Native tools below; bound buffers, pools and libraries |

## JVM (HotSpot)

| Goal | Command |
|---|---|
| Live-object histogram (supported tool) | `jcmd <pid> GC.class_histogram` |
| Live-object histogram (jmap, documented as experimental and unsupported) | `jmap -histo:live <pid>` |
| Full heap dump for retention paths | `jcmd <pid> GC.heap_dump /tmp/heap.hprof`, then open it in a heap analyser |
| Dump on OOM | `-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/dumps` |
| Native memory by JVM area | start with `-XX:NativeMemoryTracking=summary`, then `jcmd <pid> VM.native_memory summary` |
| Native growth over time | `jcmd <pid> VM.native_memory baseline`, later `jcmd <pid> VM.native_memory summary.diff` |

Limits: `-Xmx` (or `-XX:MaxRAMPercentage`, default 25% of the memory available to the JVM, which
includes container limits), `-XX:MaxMetaspaceSize` (unlimited by default),
`-XX:ReservedCodeCacheSize` (240 MB default with tiered compilation), `-Xss` (1024 KB default on
Linux x64), `-XX:MaxDirectMemorySize`.

## Go

| Goal | Command |
|---|---|
| Expose profiles in a service | `import _ "net/http/pprof"` and serve `http.DefaultServeMux` on an internal port |
| In-use heap by allocation site | `go tool pprof -top -nodefraction=0 -sample_index=inuse_space heap.pb.gz` |
| Objects instead of bytes | `-sample_index=inuse_objects` (same for both snapshots) |
| Diff inside pprof | `go tool pprof -top -diff_base before.pb.gz after.pb.gz` (negative rows shrank) |
| Save a profile from code | `runtime.GC()` then `pprof.WriteHeapProfile(f)` |
| GC trace | `GODEBUG=gctrace=1` |

Limit: `GOMEMLIMIT` (or `debug.SetMemoryLimit`), a soft limit in bytes with optional `B`, `KiB`,
`MiB`, `GiB`, `TiB`. It covers memory mapped, managed and not released by the Go runtime, and
excludes the binary, C allocations and `syscall.Mmap`. Heap profiles are sampled, so small values
are estimates.

## .NET

| Goal | Command |
|---|---|
| Install the tool | `dotnet tool install --global dotnet-gcdump` |
| GC dump of a live process (forces a gen 2 collection) | `dotnet-gcdump collect -p <pid>` |
| Type table (Size (Bytes), Count, Type) | `dotnet-gcdump report <file>.gcdump` |

On Linux and macOS the tool and the target must share `TMPDIR` and run as the same user (or
root). Limit: `DOTNET_GCHeapHardLimit` (hexadecimal bytes) or `DOTNET_GCHeapHardLimitPercent`
(hexadecimal percent); in a container without either, the hard limit defaults to the larger of
20 MB and 75% of the container limit.

## Node.js

| Goal | Command |
|---|---|
| Heap, RSS and buffer split | `process.memoryUsage()` (`rss`, `heapTotal`, `heapUsed`, `external`, `arrayBuffers`) |
| Heap snapshot on a signal | `node --heapsnapshot-signal=SIGUSR2 app.js`, then `kill -USR2 <pid>` |
| Heap snapshot from code | `v8.writeHeapSnapshot()` |
| Snapshot near the limit | `--heapsnapshot-near-heap-limit=<count>` |
| Compare snapshots | Load two `.heapsnapshot` files in Chrome DevTools, Memory panel, Comparison view |

Limit: `--max-old-space-size=<MiB>` limits V8's old space; new space (`--max-semi-space-size`),
Buffers, code and native addons are outside it. Writing a snapshot needs substantial extra memory.

## Python

| Goal | Command |
|---|---|
| Start tracing at startup | `PYTHONTRACEMALLOC=25 python app.py` (25 frames), or `tracemalloc.start(25)` |
| Growth by source line | `after.compare_to(before, "lineno")` on two `tracemalloc.take_snapshot()` results |
| CSV for `heap_diff.py` | Export `snapshot.statistics("lineno")` as `type,count,bytes` (see SKILL.md) |

tracemalloc sees Python allocations only; memory allocated by C extensions through other
allocators does not appear. Python has no built-in heap limit; budget it as `runtime: other`
with the ceiling you enforce (for example, worker recycling after N requests).

## Further sources

- [Oracle, jmap (JDK 11 tools reference)](https://docs.oracle.com/en/java/javase/11/tools/jmap.html) — `-histo[:live]` counts only live objects; jmap is experimental and unsupported.
- [Microsoft, dotnet-gcdump](https://learn.microsoft.com/dotnet/core/diagnostics/dotnet-gcdump) — collect forces a gen 2 GC; report prints Size (Bytes), Count and Type.
- [Kubernetes, Assign Memory Resources to Containers and Pods](https://kubernetes.io/docs/tasks/configure-pod-container/assign-memory-resource) — memory units, and a container that exceeds its limit is terminated (`OOMKilled`, exit code 137) and restarted.
