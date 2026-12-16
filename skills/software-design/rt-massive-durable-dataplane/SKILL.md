---
name: rt-massive-durable-dataplane
description: >-
  Designs and checks massive-scale durable realtime data planes at millions of events per second:
  thread-per-core shards, append-only shard logs, group commit, bounded-uncertainty cross-shard
  ordering, zero-gap cursor/snapshot/replay fan-out, deterministic backpressure and watermarks,
  wire envelopes and TCP/WebSocket/TLS/QUIC/HTTP3/WebTransport choices, with deterministic
  arithmetic for bytes/s, wire Gbit/s, CPU ns, batch sizes, retention and fan-out. Use when the
  user designs a 1M-10M+ events/s durable stream, live fan-out, shard log, backpressure,
  protocol or wire budget, or asks whether a realtime data plane can sustain a target load.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "massive durable realtime data plane, 10 million events per second, thread-per-core shard, durable live fanout, zero-gap cursor replay, wire envelope budget, group commit data plane, backpressure watermark, quic, http3, webtransport"
---

# Massive Durable Realtime Data Plane

A 10M events/s durable live system is an arithmetic and failure-model problem before it is a
transport problem. Compute bytes, wire rates, CPU nanoseconds, batch sizes, flush rates, retained
bytes and fan-out amplification first; reject impossible combinations; then design the shard
runtime, transport, ordering and backpressure contracts around the numbers. This skill composes
`durable-append-log`, `bounded-uncertainty-clock`, `concurrency`, `distributed-systems-fundamentals`
and `consistency-models`; it does not duplicate them.

## When to use

- Designing a durable realtime data plane at 1M-10M+ events/s with append-only shard logs.
- Choosing thread-per-core shards, SPSC rings, cache-line padding and async I/O ownership.
- Planning live fan-out, coalescing, bounded per-connection queues and backpressure watermarks.
- Designing zero-gap subscription with snapshot, durable cursor, replay and epoch handling.
- Sizing wire envelopes and transport assumptions across TCP/WebSocket/TLS/QUIC/HTTP3/WebTransport.
- Checking whether a proposed numbers sheet is internally consistent and safe to build.
- Reviewing a realtime data plane for hidden assumptions that static checks cannot prove.

## When not to use

- Ordinary chat, notifications, SSE, Socket.IO or small WebSocket apps: use `realtime-systems`.
- Storage engine internals such as fsync/fdatasync, O_DIRECT, NVMe FUA/Flush and log recovery:
  use `durable-append-log`.
- Clock bounds, TrueTime/ClockBound, commit-wait and HLC: use `bounded-uncertainty-clock`.
- General pools, Little's Law basics, lock ordering and queue theory: use `concurrency`.
- Event envelope attributes/CloudEvents schema compatibility: use `event-driven-architecture`.
- Outbox/inbox/saga semantics: use `reliable-messaging`.
- Fleet/region capacity planning after per-node arithmetic: use `capacity-planning` and
  `mission-critical-architecture`.
- SSR, hydration and Core Web Vitals: use `server-side-rendering`.

## Core principles

1. **Show units and assumptions.** State decimal GB vs GiB, GB/s vs Gbit/s, payload vs wire,
   per-frame vs per-packet, and which headers are included. A payload rate is not link capacity.
2. **Two tiers, one owner per shard.** Stateless connection gateways own sockets and local fan-out;
   durable topic routers own shards, shard logs, dedup and sequence numbers. One writer per shard
   with explicit failover fencing. No global consensus over every event.
3. **Per-shard arithmetic is the gate.** Batch records/bytes cover the flush window; CPU has
   `cores × 1e9 / events_per_s` ns/event; retention fits storage; fan-out fits egress. Hot shards
   do not borrow average headroom.
4. **Durability is a protocol, not a write call.** ACK only after the declared durable primitive
   (and commit-wait when required). A log write/io_uring completion is not fsync; O_DIRECT is not
   durability; follower page cache is not power-loss persistence. Quorum (Raft majority current
   term), Byzantine thresholds and Kafka ISR `acks=all` are different failure models.
5. **Order only where the contract earns it.** Per-topic shard order needs one fenced writer.
   Cross-shard real-time order needs bounded clock intervals and commit-wait; an optional wait
   gives only the weaker guarantee. HLC is causal metadata, not bounded UTC.
6. **Backpressure is bounded and deterministic.** Every queue has capacity, high/low watermarks
   (`low < high <= capacity`), max in-flight bytes/records, and a shedding policy. Never block the
   topic fan-out loop on a slow reader. Backpressure percentages are local policy, not standards.
7. **Zero gap is a handshake, not a hope.** Attach live subscription, snapshot at sequence `S`,
   queue live frames, send snapshot `S`, drop `<= S`, forward `> S` in order, include epoch and
   durable cursor; overflow aborts before partial application with retry. Unreliable datagrams are
   not gap-free state transport.
8. **Wire contracts cite protocol facts.** WebSocket RFC 6455, TLS 1.3 RFC 8446, QUIC RFC 9000,
   HTTP/3 RFC 9114, QUIC datagrams RFC 9221 and HTTP Datagrams/Capsule RFC 9297 are distinct.
   WebTransport over HTTP/3 is still a draft as of 2026-12-16, not an RFC.
9. **Validate untrusted buffers before reading.** Zero-copy does not mean unchecked. Use verifier
   limits/depth/bounds checks, exact payload lengths and checked overflow before allocation.
10. **Static checks are a floor.** They prove declared arithmetic/invariants, not real events/s,
    memory bounds, clock bounds, line rate, zero-gap join or crash recovery. Runtime load, fault,
    crash and browser/protocol tests remain required.

## Workflow

1. **Fix the envelope.** Write global rate, payload bytes, shards, cores, required CPU ns, retention,
   per-connection cap and fan-out count. Record units and whether rates are averages or peaks.
2. **Compute the baselines.** Run the formulas in `references/arithmetic.md` or
   `scripts/dataplane_budget.py`. Mark any metric above link, CPU, storage or queue capacity.
3. **Declare shard ownership.** Choose bounded-load partitioning (link `data-partitioning`), one
   shard writer, thread-per-core runtime, SPSC/cross-core queues and async I/O; state failover
   fencing and dedup/sequence recovery (link `durable-append-log`).
4. **Design the write and ACK path.** Dedup key scope/retention, sequence reservation rollback,
   group commit batch limits, local durable flush, replication failure model and ACK order.
5. **Design ordering.** Per-topic order in the shard; for cross-shard transactions declare bounded
   interval source, commit timestamp (`latest`/`midpoint`), commit-wait, clock failure behavior
   and parked-request memory (link `bounded-uncertainty-clock`).
6. **Design fan-out and backpressure.** Per-socket byte and frame caps, watermarks/hysteresis,
   coalescing keys/ticks and cardinality bounds, durable barrier semantics, reconnect backoff and
   terminal resync behavior.
7. **Design zero-gap join/replay.** Snapshot source/sequence/epoch, live attach order, per-join
   queue caps, overflow abort, gap detection, replay retention and fallback snapshot.
8. **Choose wire stack and envelope.** Run `scripts/wire_contract.py` to check protocol claims and
   TCP/TLS/WebSocket framing arithmetic. Do not use TLS record overhead for QUIC packet
   protection; model each transport separately.
9. **Review failure paths.** Overload drops, slow readers, reconnect storms, shard leader failover,
   clock disruption, torn log tail, partial JSON/flatbuffer, datagram loss/reordering, compaction
   racing with snapshot/replay, and token/lease expiry.
10. **Prove at runtime.** Run load/soak/fault tests, zero-gap join churn, crash/power-loss tests,
    clock disruption, network shaping and memory profiling. Record evidence; never substitute the
    static check for those proofs.

## Decision guide

| Situation | Choose | Why |
|---|---|---|
| 10M events/s with global consensus per event | Reject; shard by topic with bounded-load ownership | WAN/fiber RTT and consensus latency make per-event global order unusable |
| Per-topic durable stream order | One fenced writer per shard + monotonic committed seq | Cheap and clear; cross-shard still unordered unless commit-wait |
| Cross-shard real-time transaction | Bounded clock interval + `latest` commit + commit-wait | Needs bounded uncertainty; `2ε` wait unless overlap is proven |
| Single-shard durable write | Local durability + replication policy | No clock wait needed; only cross-shard transactions wait |
| High-rate durable storage | Group commit across independent shard logs | Amortizes fsync; verify measured device flush capacity |
| Slow live subscriber | Bounded per-connection queue, coalesce ephemeral, resync/close | Slow reader must not block the fan-out loop |
| Browser live transport | WebSocket/TCP or HTTP/3/WebTransport with explicit semantics | TCP is ordered; QUIC streams are ordered per stream, datagrams are unreliable |
| Zero-gap attach under hot topic | Live attach + snapshot + queued cursor + replay + epoch | Prevents lost/duplicate between snapshot and live |
| Reconnect storm | Backoff with true equal/full jitter + measured token bucket | Avoids thundering herd; 2% is policy, not a standard |
| Unknown QUIC/WebTransport claim | Cite RFC 9221/9297/9114 separately and draft-17 status | Prevents false standards claims and wrong framing math |

## Examples

Commands:

```bash
python3 scripts/dataplane_budget.py assets/examples/dataplane-valid.yaml
python3 scripts/wire_contract.py assets/examples/transport-valid.yaml
python3 tools/repo/run_checks.py --only rt-massive-durable-dataplane
python3 tools/repo/seed_benchmark.py --only dataplane-underbatched --only ws-close-code-4008-standard
```

Wire arithmetic for 512 B payload, IPv4 20 + TCP 20 (no options) + Ethernet header 14 + FCS 4 +
IPG 12 + preamble 7 + SFD 1 + WebSocket unmasked header 4:

```text
pre-TLS = 512 + 4 + 78 = 594 B/frame
594 * 8 * 10,000,000 / 1e9 = 47.52 Gbps
TLS 1.3 unpadded AES-GCM overhead = 5 header + 1 inner content type + 16 tag = 22 B
with TLS = 616 B/frame -> 49.28 Gbps (one frame per record)
```

616 B is inside our 50 Gbps link fixture. This is nominal sender math: TCP options, ACKs,
retransmits, batching, encryption protocol differences, FEC/line coding and receiver IFG behavior
change actual capacity.

Group commit baseline:

```text
1,024 shards × 1,000 windows/s = 1,024,000 aggregate flushes/s
10,000,000 / 1,024,000 = 9.765625 events/flush -> ceil = 10 records per shard window
```

Backend log framing, alignment, fsync/FUA/Flush and recovery: use `durable-append-log`.
Clock intervals, PTP/chrony/ClockBound bounds and commit-wait: use `bounded-uncertainty-clock`.

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Data-plane budget | `python3 tools/repo/run_checks.py --only rt-massive-durable-dataplane` | Declared group commit, CPU, wire/egress, retention, ordering wait, watermarks, zero-gap fields and durability claims satisfy arithmetic/invariant rules | Real events/s, memory bounds, CPU occupancy, device capacity or runtime zero-gap |
| Wire contract | `python3 scripts/wire_contract.py TRANSPORT.yaml` | WebSocket/TLS/QUIC/HTTP3/WebTransport claim rules, close-code ranges, 0-RTT replay flag, framing assumptions and link budget | Wire captures, TLS/QUIC conformance, real Ethernet/FEC/switch behavior |
| Seeded defects | `python3 tools/repo/seed_benchmark.py --only dataplane-underbatched --only ws-close-code-4008-standard` | Underbatched plan and private close code misuse are detected and located while clean fixtures pass | Production correctness |
| Runtime proof | Load/soak/fault, slow-reader, join-churn, clock disruption, packet loss/reorder and crash tests | Running system behavior under chosen faults/loads | Formal proof of all schedules |
| Operational proof | Metrics/alerts for lag, queue depth, drop/resync, flush latency, clock state and replay | Observability of the declared limits | That limits are correctly chosen |

Limits: deterministic checks read manifests and compute arithmetic. They cannot measure actual
`events_per_s`, CPU cycles, memory footprint, fsync latency, clock bound, network capacity,
zero-gap correctness or protocol interoperability. Those require runtime and environment-specific
proofs.

## Checklist

- [ ] Rate, payload, wire frame, units and peak vs average assumptions are explicit.
- [ ] Group-commit records/bytes and aggregate flush rate fit measured hardware.
- [ ] CPU ns/event includes headroom for non-data-plane work and hot-shard skew.
- [ ] Shard ownership, fenced failover, sequence gaps and dedup retention/persistence are defined.
- [ ] Per-topic order and cross-shard order mechanisms are separate and honest about guarantees.
- [ ] Bounded clock intervals and commit-wait are used only where external order is claimed.
- [ ] Every queue has byte/frame capacity, watermarks, hysteresis and shedding/resync policy.
- [ ] Coalescing is limited to latest-state ephemeral data and bounded cardinality.
- [ ] Zero-gap join uses snapshot/cursor/queue/replay/epoch and abort-before-partial-apply.
- [ ] Wire protocol facts, framing headers and transport-layer overhead are correct and cited.
- [ ] Untrusted buffer validation covers bounds, overflow, depth, enums and allocation limits.
- [ ] `dataplane_budget.py` and `wire_contract.py` pass; runtime load/fault/crash proofs exist.

## Sharp edges

- **Payload ≠ wire.** 40.96 Gbps payload becomes ~49.28 Gbps with nominal TCP/IP/Ethernet/WS/TLS
  assumptions; batching changes per-event overhead, but ACKs/retransmits/FEC/padding still exist.
- **One event per packet is worst case.** Coalescing/record packing amortizes TCP/IP/TLS/Ethernet
  headers; do not compare a batched design to an unbatched budget without saying which.
- **`O_DIRECT` and `io_uring` do not equal durability.** A write completion can precede stable
  storage and io_uring completions can reorder. Use `durable-append-log` and runtime crash tests.
- **WebSocket 4008 is private use.** Codes 4000-4999 cannot be registered/standard; 1004, 1005,
  1006 and 1015 must not be sent in Close frames. WebTransport has no WebSocket close code.
- **`tcp_notsent_lowat` does not rewrite TCP history.** It bounds unsent kernel-queue bytes and
  backpressures `sendmsg`; bytes already accepted/in-flight remain in order. Enforce durable
  barriers in user space before enqueue and consider separate streams/connections for durable data.
- **QUIC datagrams are not streams.** RFC 9221 datagrams are unreliable, unordered relative to
  streams/other datagrams and have no retransmission; a `tick_id` alone cannot order them against
  a snapshot/durable frame on another stream. Use explicit barriers/acks or one ordered stream.
- **WebTransport is still a draft.** Do not cite RFC 9297 as WebTransport; it defines HTTP Datagrams
  and Capsule Protocol. State draft-17 status as of 2026-12-16.
- **HLC is not TrueTime.** Causal HLC metadata does not authorize cross-shard commit-wait claims.
- **2% token bucket and watermark percentages are policy.** Derive them from measured handshake
  capacity/queues; token buckets start full unless configured otherwise, so burst depth matters.
- **Equal jitter is `temp/2 + uniform(0, temp/2)`.** `temp × uniform(0.5, 1.5)` is symmetric ±50%
  jitter and can exceed the cap unless clamped.
- **TTL across hops cannot use host-local monotonic values.** Use a bounded absolute time base or
  pre-decremented worst-case hop budgets; per-hop monotonic only measures local residence.
- **CRC32C field must be zeroed/excluded.** Otherwise coverage is circular; recompute if mutable
  header fields are covered. CRC is error detection, not authentication.
- **ARM64 cache lines are implementation-defined.** Do not hardcode 128 B; detect at runtime or
  over-align. C×(C−1) directed SPSC rings grow quadratically and require strict producer/consumer
  ownership and memory ordering.

## Related skills

- `bounded-uncertainty-clock` — prerequisite for intervals, commit-wait and fail-closed clock state.
- `durable-append-log` — prerequisite for WAL framing, flush/FUA semantics, group commit, recovery.
- `concurrency` — Little's Law, bounded pools, backpressure, cancellation and lock ordering.
- `distributed-systems-fundamentals` — quorum, consensus, leases/fencing, failure domains.
- `consistency-models` — linearizability, serializability, causal and bounded staleness guarantees.
- `data-partitioning` — bounded-load and skew-aware sharding; hot-key treatment.
- `event-driven-architecture` — event semantics, CloudEvents attributes and schema compatibility.
- `reliable-messaging` — idempotency, outbox/inbox, delivery semantics and compensation.
- `capacity-planning` — fleet/region sizing after per-node arithmetic.
- `performance-engineering`, `resilience-patterns`, `resilience-testing` — measurement, timeouts,
  retries, fault injection and load/soak proof.
- `observability-engineering` — lag, queue, drop, resync, flush and clock metrics.
- `realtime-systems` — basic WebSocket/SSE/Socket.IO; this skill owns massive durable fan-out.

## Reference files

- [references/architecture.md](references/architecture.md) — two-tier split, shard ownership,
  thread-per-core/SPSC/NUMA, backpressure, coalescing, zero-gap join, reconnect and failure paths.
- [references/wire-and-transport.md](references/wire-and-transport.md) — envelope validation,
  WebSocket/TLS/QUIC/HTTP3/WebTransport facts, RFC 9221/9297 distinctions and framing traps.
- [references/ordering-and-fanout.md](references/ordering-and-fanout.md) — bounded clock ordering,
  commit-wait batch math, Little's Law residency, durable barriers and fan-out state machine.
- [references/arithmetic.md](references/arithmetic.md) — worked numbers, units, batching, wire
  overhead, retention, CPU, flush capacity, fiber latency and common arithmetic mistakes.

## Sources

- [RFC 6455: WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455.txt) — framing, extended length, masking, close codes and control-frame rules.
- [IANA WebSocket Protocol Registries](https://www.iana.org/assignments/websocket/websocket.xhtml) — close code registry; 4000-4999 private use.
- [RFC 8446: TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.txt) — plaintext/ciphertext limits, inner content type, AEAD expansion, 0-RTT replay.
- [RFC 5116: AEAD Interface](https://www.rfc-editor.org/rfc/rfc5116.html) — AES-GCM 16-octet authentication tag.
- [RFC 9000: QUIC](https://www.rfc-editor.org/rfc/rfc9000.html) — UDP transport, streams, Retry/NEW_TOKEN, 3x anti-amplification, 0-RTT.
- [RFC 9114: HTTP/3](https://www.rfc-editor.org/rfc/rfc9114.html) — HTTP/3 over QUIC, streams and early data replay.
- [RFC 9221: QUIC Datagrams](https://www.rfc-editor.org/rfc/rfc9221.html) — unreliable DATAGRAM frames, negotiation and no retransmission.
- [RFC 9297: HTTP Datagrams and Capsule Protocol](https://www.rfc-editor.org/rfc/rfc9297.html) — HTTP datagrams/capsules, not WebTransport.
- [IETF draft-ietf-webtrans-http3-17](https://datatracker.ietf.org/doc/draft-ietf-webtrans-http3/) — WebTransport over HTTP/3 draft status (2026-11-02).
- [RFC 791: IPv4](https://www.rfc-editor.org/rfc/rfc791.html), [RFC 9293: TCP](https://www.rfc-editor.org/rfc/rfc9293.html), [RFC 894: IP over Ethernet](https://www.rfc-editor.org/rfc/rfc894.html) — minimum headers, TCP stream ordering and Ethernet framing.
- [Cisco: Bandwidth, Packets Per Second and Other Network Performance Metrics](https://sec.cloudapps.cisco.com/security/center/resources/network_performance_metrics.html) and [Cisco: FCS errors and IPG](https://www.cisco.com/c/en/us/support/docs/switches/catalyst-9600-series-switches/217413-understand-why-fcs-errors-input-errors.html) — Ethernet frame fields and nominal/shrinking IFG caveats.
- [Linux tcp_notsent_lowat](https://www.kernel.org/doc/html/latest/networking/ip-sysctl.html) and [TCP(7)](https://man7.org/linux/man-pages/man7/tcp.7.html) — unsent write-queue limit and reliable ordered byte stream.
- [Linux sendmsg(2)](https://man7.org/linux/man-pages/man2/sendmsg.2.html), [writev(2)](https://man7.org/linux/man-pages/man2/writev.2.html), [io_uring(7)](https://man7.org/linux/man-pages/man7/io_uring.7.html) — partial/scatter-gather writes and out-of-order completions/send caveats.
- [Linux socket(7)](https://man7.org/linux/man-pages/man7/socket.7.html) and [eBPF bpf_sk_select_reuseport](https://docs.ebpf.io/linux/helper-function/bpf_sk_select_reuseport/) — SO_REUSEPORT and BPF selection.
- [Linux man-pages: open(2)](https://man7.org/linux/man-pages/man2/open.2.html), [fsync(2)](https://man7.org/linux/man-pages/man2/fsync.2.html), [statx(2)](https://man7.org/linux/man-pages/man2/statx.2.html) — O_DIRECT alignment, O_SYNC, fsync/fdatasync and DIOALIGN.
- [NVM Express NVM Command Set](https://nvmexpress.org/specification/nvm-express-base-specification) — volatile write cache, FUA and Flush semantics.
- [Apache Kafka 4.4 topic configs](https://kafka.apache.org/44/configuration/topic-configs) and [producer configs](https://kafka.apache.org/44/configuration/producer-configs) — ISR, min.insync.replicas, acks=all and flush defaults.
- [Raft paper](https://raft.github.io/raft.pdf) — current-term majority commit and stable storage.
- [Google Cloud Spanner: TrueTime and external consistency](https://docs.cloud.google.com/spanner/docs/true-time-external-consistency), [Spanner OSDI 2012](https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf) and [Spanner external consistency blog](https://cloud.google.com/blog/products/databases/strict-serializability-and-external-consistency-in-spanner) — bounded intervals and commit-wait.
- [chrony FAQ](https://chrony-project.org/faq.html), [chrony chronyc](https://chrony-project.org/doc/4.8/chronyc.html), [AWS ClockBound concepts](https://aws.github.io/clock-bound/docs/concepts), [AWS EC2 time sync](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/set-time.html) — NTP/chrony/PTP bounds and untrusted states.
- [Kulkarni et al., HLC](https://cse.buffalo.edu/tech-reports/2014-04.pdf) — causal hybrid logical clocks.
- [Seastar shared-nothing design](https://seastar.io/shared-nothing/) and [Glommio docs](https://docs.rs/glommio/latest/glommio/) — thread-per-core runtime model.
- [LMAX Disruptor technical paper](https://lmax-exchange.github.io/disruptor/disruptor.html), [Linux kernel false sharing](https://docs.kernel.org/kernel-hacking/false-sharing.html) — ring buffers, cache lines and false sharing.
- [ARM CTR_EL0](https://support.arm.com/documentation/ddi0601/2026-09/AArch64-Registers/CTR-EL0--Cache-Type-Register) and [Linux arm64 cache detection](https://github.com/torvalds/linux/blob/master/arch/arm64/include/asm/cache.h) — implementation-defined cache line size.
- [Little, A Proof for the Queuing Formula L = λW](https://pubsonline.informs.org/doi/10.1287/opre.9.3.383) — stationarity conditions for Little's Law.
- [RFC 2698: Two Rate Three Color Marker](https://www.rfc-editor.org/rfc/rfc2698.html) — token bucket rates/burst; no universal 2% rule.
- [AWS: Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/) — full/equal/decorrelated jitter formulas.
- [RFC 9260: SCTP CRC32c](https://www.rfc-editor.org/rfc/rfc9260.html) and [RFC 791: IPv4 checksum](https://www.rfc-editor.org/rfc/rfc791.html) — zero-fill checksum procedure.
- [FlatBuffers verifier](https://flatbuffers.dev/languages/cpp), [Cap'n Proto encoding](https://capnproto.org/encoding.html), [SBE](https://github.com/real-logic/simple-binary-encoding/wiki/Home) — untrusted buffer validation and schema evolution.
- [CloudEvents spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) — event attribute semantics and required attributes.
