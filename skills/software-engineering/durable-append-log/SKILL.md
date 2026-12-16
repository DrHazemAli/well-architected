---
name: durable-append-log
description: >-
  Designs and checks durable append-only logs: segment and record framing, checksums and
  torn-tail recovery, fsync/fdatasync semantics, O_DIRECT/O_SYNC alignment, io_uring batching,
  NVMe volatile write cache, FUA and flush, group-commit arithmetic, retention capacity and
  acknowledgement versus persistence. Use when the user builds a WAL, shard log or event-store
  segment, asks about group commit, fsync cost, O_DIRECT, io_uring, NVMe flush, crash recovery or
  whether an append is durable before acknowledgement.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "durable append log, wal storage engine, shard log, group commit, fsync, fdatasync, o_direct alignment, io_uring fsync, nvme flush, fua, torn tail recovery, segment log"
---

# Durable Append Log

An append-only log is a storage engine, not a file opened with `write()`. Durability depends on the
exact chain from record framing to checksum to device cache semantics to ACK. Group commit makes
high write rates possible by amortizing flushes, but arithmetic is only a plan: a real device must
sustain the required flush rate, and a crash test must prove recovery.

## When to use

- Building a WAL, shard log, event-store segment or replicated log.
- Choosing record framing, checksums, segment rotation, torn-tail recovery or replay cursors.
- Deciding whether an ACK waits for append, `fsync`/`fdatasync`, FUA/Flush or replication.
- Sizing group-commit batches, flush latency, alignment and retention capacity.
- Reviewing `O_DIRECT`, `O_SYNC`, `io_uring`, NVMe write cache, FUA or Flush claims.
- A load or crash failure suggests acknowledged data was lost or a torn tail corrupted replay.

## When not to use

- Event envelope/schema semantics and compatibility: use `event-driven-architecture`.
- Outbox, inbox, idempotent consumer, saga or delivery semantics: use `reliable-messaging`.
- Restoring deleted production rows from backups/binlogs: use `live-db-deleted-rows-recovery`.
- Clock uncertainty, TrueTime or cross-shard commit-wait: use `bounded-uncertainty-clock`.
- Full realtime shard topology, fan-out, wire protocol and backpressure: use
  `rt-massive-durable-dataplane`.
- Relational schema changes: use `schema-migrations`.

## Core principles

1. **ACK means a declared durability point.** `ack_after` is `appended`, `flushed` or `replicated`.
   "Flushed" means a real durable primitive completed on the node(s) whose loss you claim to
   survive. A write completion is not an `fsync`.
2. **`O_DIRECT` is about cache bypass, not durability.** `open(2)` documents that `O_DIRECT` alone
   does not provide `O_SYNC` guarantees. Use `O_SYNC`/`O_DSYNC` or an explicit flush/FUA sequence.
   Alignment is filesystem/device-specific; query `statx(2)` `STATX_DIOALIGN` and the block device
   rather than assuming 4096 B.
3. **`io_uring` completions can reorder.** Do not infer log order from submission order. A single
   serialized writer per shard, linked operations or explicit sequencing is required. `io_uring`
   write completion is not an `fsync`/`fdatasync`/FUA/Flush completion.
4. **Group commit is arithmetic plus hardware capacity.** Per shard,
   `required_records = ceil((append_rate / shards) * flush_latency_ms / 1000)`. Batch records and
   bytes must cover it, and aggregate required flushes/s must fit measured device capability. A
   1 ms timer can dominate a 256 KiB byte threshold at moderate per-shard rates.
5. **Checksum coverage is defined, not circular.** If CRC32C sits in the record header, either
   zero-fill the field before computing and verifying (RFC 9260 does this for SCTP CRC32c) or
   exclude the field from coverage. Define byte order and whether padding/header fields are
   covered. CRC is error detection, not authentication.
6. **Torn tails need a recovery rule.** Truncate/reject the first invalid tail using checksum and
   length validation; never silently ignore a torn tail. Fsync a directory when a new segment file
   is created if its directory entry must survive a crash.
7. **Volatile caches lie unless flushed.** NVMe specs describe a volatile write cache: if enabled,
   FUA is not set and no successful Flush completed before power loss, reads may return older data.
   FUA requires nonvolatile media before command completion, but does not imply ordering with other
   commands; use Flush or explicit ordering as needed.
8. **Sequence and dedup survive failure.** Publish only committed sequences. On leader/crash
   recovery, truncate uncommitted reservations or fence the old writer with an epoch; otherwise
   "gap-free" breaks. Dedup indexes must cover the retry window at peak rate and be rebuilt or
   persisted across restart; conflicting payloads for the same key must be rejected.

## Workflow

1. **Declare workload and record size.** Name payload, header and checksum bytes, append rate and
   shard count. Decide retention.
2. **Choose framing and fairness.** Pick segment size, max record size, checksum algorithm,
   little/big endian fields, alignment and record boundary rules. Define a verifier for untrusted
   or crash-recovered buffers.
3. **Choose the durability primitive.** Select `fdatasync`, `fsync`, `O_DSYNC`, NVMe FUA or Flush,
   and say whether directory fsync is needed for new segment creation. Record the OS/filesystem
   assumptions.
4. **Set ACK and replication semantics.** Do not call an append durable before the declared
   flush/replication point. Do not conflate Kafka-style ISR `acks=all` with a majority quorum;
   state the actual replication protocol and failure model.
5. **Size group commit.** Calculate required records/bytes per shard for the batch window, set
   limits and verify aggregate flush rate against measured capacity. Include queueing latency in
   the caller's latency budget.
6. **Validate recovery and sequencing.** Define torn-tail truncation, checksum failure, recovery
   replay, sequence reservation rollback/fencing and dedup retention/rebuild.
7. **Check the plan.** Run `scripts/log_plan.py` on the manifest; add it to a gate if the log
   layout is architectural.
8. **Prove runtime behavior.** On the target kernel/filesystem/device, run crash/power-loss tests,
   torn-write injection, fsync latency measurements, fsync-capacity benchmarks and recovery
   validation. The static checker cannot prove device honesty or latency.

## Decision guide

| Situation | Choice | Why |
|---|---|---|
| Single node, tolerate power loss | `fdatasync`/`fsync` or FUA/Flush before ACK | OS and device caches can otherwise lose recent writes |
| Replicated log, node loss only | State failure model; replicate and ACK after required durable acks | Replication alone does not protect unflushed caches |
| High write rate | Group commit across independent shard logs | Amortizes flush latency and syscall overhead |
| Latency-sensitive small writes | Measure batch window + flush latency | 1 ms timer can dominate and expose queueing delay |
| Direct I/O chosen | Probe alignment with `statx`/device; still declare sync primitive | `O_DIRECT` avoids cache effects, not power-loss loss |
| New segment files | Flush data and fsync directory when entry survival matters | Data fsync alone does not guarantee directory entry |
| Torn tail at recovery | Validate record length/checksum and truncate or reject | Prevents replaying partial records |
| Retry window for idempotency | Size/persist dedup index; rebuild from durable log | Bounded ring can evict keys and duplicate writes |
| Device/cache behavior unknown | Require crash/power-loss test on target hardware | Spec assumptions and daemon behavior must be verified |

## Examples

Manifest:

```yaml
schema_version: 1
name: orders-log
shards: 1024
append_rate_per_s: 10000000
record: {payload_bytes: 512, header_bytes: 24, checksum_bytes: 4}
storage:
  ack_after: flushed
  sync_primitive: fdatasync
  direct_io: true
  alignment: {block_bytes: 4096, offset_bytes: 4096, length_bytes: 4096, buffer_bytes: 4096}
  volatile_write_cache: true
  fua: false
  flush_before_ack: true
  checksum_algorithm: crc32c
  torn_tail: truncate
  max_record_bytes: 65536
  segment_bytes: 1073741824
  retention_s: 60
  storage_bytes_per_shard: 400000000
  max_flushes_per_s: 1500000
group_commit:
  flush_latency_ms: 1
  max_batch_records: 10
  max_batch_bytes: 8192
```

Batch arithmetic at 10M/s over 1,024 shards:

```text
per-shard rate = 10,000,000 / 1,024 = 9,765.625 records/s
required per 1 ms window = ceil(9,765.625 * 0.001) = 10 records
record bytes = 512 + 24 + 4 = 540 B
required batch bytes = 10 * 540 = 5,400 B
aggregate flushes/s = 1,024 * (1000 / 1) = 1,024,000
average batch = 10,000,000 / 1,024,000 = 9.765625 records
```

This arithmetic does not prove a device can sustain 1,024,000 durable flushes/s. Measure target
hardware and set `max_flushes_per_s` from that evidence.

Commands:

```bash
python3 scripts/log_plan.py assets/examples/log-plan-valid.yaml
python3 tools/repo/seed_benchmark.py --only log-underbatched
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Log plan | `python3 tools/repo/run_checks.py --only durable-append-log` | Batch arithmetic, alignment, ACK/sync/cache declarations, checksum/torn-tail rule, segment fit, retention and declared flush capacity; invalid schema exits 2 | Real fsync latency, cache honesty, device flush capacity or recovery correctness |
| Seeded defect | `python3 tools/repo/seed_benchmark.py --only log-underbatched` | Underbatched group commit is detected with locator while clean plan passes | That production traffic matches the declared rate |
| Runtime crash test | Inject power loss/torn tail on target filesystem/NVMe and replay | The chosen flush/FUA/Flush sequence preserves acknowledged records and recovery rule works | Formal verification of filesystem/device firmware |
| Capacity benchmark | Measure p99 flush latency and sustained flushes/s with target concurrency | Declared `max_flushes_per_s` and batch window are realistic | That peak bursts stay within capacity |

Limits: deterministic checks read declared plan fields. They cannot verify device/firmware cache
behavior, filesystem `O_DIRECT` alignment, io_uring ordering at runtime, actual fsync cost or
whether crash recovery was tested.

## Checklist

- [ ] Record framing, segment size, max record size and checksum coverage are specified.
- [ ] Checksum field zero-fill/exclusion rule is defined; torn-tail recovery truncates/rejects.
- [ ] O_DIRECT alignment is probed, not assumed; durability uses fsync/fdatasync/O_DSYNC/FUA/Flush.
- [ ] Directory fsync is considered for newly created segment files.
- [ ] Group commit batch records/bytes cover the per-shard rate and flush window.
- [ ] Aggregate flush rate is backed by measured device capacity.
- [ ] ACK waits for the declared durable primitive/replication point; failure model is named.
- [ ] Sequence reservation/failover and dedup retention/persistence rules are explicit.
- [ ] Retention fits storage; flush latency and queueing are reflected in latency budget.
- [ ] Runtime crash/power-loss, torn-tail and benchmark proofs exist.

## Sharp edges

- **`fsync` vs `fdatasync`:** `fdatasync` skips metadata not needed to retrieve data, but a size
  change requires metadata flush. `fsync` does not necessarily flush the directory entry.
- **`O_DIRECT` is not `O_SYNC`.** Misaligned requests may return `EINVAL` or fall back; probe
  support and alignment.
- **io_uring ordering:** completions can arrive out of order; a single outstanding stream of log
  writes or explicit ordering is required. Zero-copy is specific, not automatic.
- **Kafka ISR versus quorum:** `acks=all` waits for the full current ISR; it is not a fixed
  majority and can shrink unless `min.insync.replicas` protects it. Kafka default flushing relies
  on replication/OS behavior, not per-message fsync.
- **CRC32C is not a MAC.** It detects accidental corruption; it does not stop tampering. Protect
  logs at rest and in transit separately.
- **Uncommitted sequence reservations:** truncate or fence on failover; never expose an uncommitted
  sequence to clients as committed.

## Related skills

- `reliable-messaging` — delivery semantics, outbox/inbox, idempotent consumers and sagas.
- `event-driven-architecture` — event envelopes, CloudEvents attributes and schema compatibility.
- `concurrency` — bounded queues, backpressure and Little's Law conditions.
- `performance-engineering` — benchmark method, percentiles and regression gates.
- `capacity-planning` — fleet/device sizing from per-operation cost.
- `observability-engineering` — flush latency, queue depth, replay lag and disk saturation.
- `resilience-patterns` — timeouts, retries, bulkheads and failure handling.
- `live-db-deleted-rows-recovery` — restoring lost rows from WAL/backups.
- `bounded-uncertainty-clock` and `rt-massive-durable-dataplane` — clock bounds and full shard
  data-plane architecture that consumes this storage contract.

## Reference files

- [references/storage-io.md](references/storage-io.md) — fsync/fdatasync, O_DIRECT/O_SYNC, io_uring,
  NVMe FUA/Flush and replication/flush caveats.
- [references/log-format-and-recovery.md](references/log-format-and-recovery.md) — record framing,
  checksum coverage, torn-tail recovery, group commit math, dedup and sequence fencing.

## Sources

- [Linux fsync(2)](https://man7.org/linux/man-pages/man2/fsync.2.html) — data/metadata flush, directory fsync and `fdatasync` exceptions.
- [Linux open(2)](https://man7.org/linux/man-pages/man2/open.2.html) — `O_DIRECT`, `O_SYNC`, `O_DSYNC` and alignment caveats.
- [Linux statx(2)](https://man7.org/linux/man-pages/man2/statx.2.html) — `STATX_DIOALIGN` memory/offset alignment reporting.
- [Linux io_uring(7)](https://man7.org/linux/man-pages/man7/io_uring.7.html) — SQ/CQ rings, completion ordering, `IOSQE_IO_LINK` and stream-send caveats.
- [Linux kernel: io_uring zero-copy Rx](https://docs.kernel.org/networking/iou-zcrx.html) — zero-copy is a specific configured feature, not automatic.
- [NVM Express NVM Command Set Specification](https://nvmexpress.org/specification/nvm-express-base-specification) and [NVM Command Set 1.0c/1.1](https://nvmexpress.org/wp-content/uploads/NVM-Express-NVM-Command-Set-Specification-1.0c-2022.10.03-Ratified.pdf) — volatile write cache, FUA and Flush requirements.
- [NVM Express Base Specification](https://nvmexpress.org/wp-content/uploads/NVM-Express-1_4c-2021.03.09-Ratified-3.pdf) — Flush command semantics.
- [Apache Kafka 4.4 topic configs](https://kafka.apache.org/44/configuration/topic-configs) — `min.insync.replicas`, `flush.messages`, `flush.ms`, `unclean.leader.election.enable`.
- [Apache Kafka 4.4 producer configs](https://kafka.apache.org/44/configuration/producer-configs) — `acks=all` and ISR behavior.
- [Apache Kafka design](https://kafka.apache.org/documentation/#design_ha) — replication, ISR and durability guarantees.
- [Raft paper](https://raft.github.io/raft.pdf) — current-term majority commit rule and stable storage before responses.
- [RFC 9260: SCTP](https://www.rfc-editor.org/rfc/rfc9260.html) — CRC32c zero-fill procedure and error-detection scope.
- [RFC 791: IPv4](https://www.rfc-editor.org/rfc/rfc791.html) — header checksum zeroed before computation.
