# Storage I/O and Durability Semantics

## Linux primitives

| Primitive | What it guarantees | Caveats |
|---|---|---|
| `fdatasync(fd)` | Flushes data and metadata required to retrieve it | Metadata needed for retrieval (such as file size change) is flushed; unrelated metadata may not be; does not guarantee directory entry |
| `fsync(fd)` | Flushes file data and metadata and requests device cache flush | Still need directory `fsync` for a new directory entry; device/filesystem must honor flush |
| `O_SYNC` / `O_DSYNC` | Synchronous I/O write semantics at open/write time | Performance cost; still define directory and replication behavior |
| `O_DIRECT` | Tries to bypass page cache for file I/O | Not a durability guarantee by itself; alignment is filesystem/device-specific; `open(2)` says use `O_SYNC` for synchronous guarantees |
| `io_uring` | Shared submission/completion rings and batched async I/O | Completions may reorder; write completion is not `fsync`; one outstanding send per stream socket is generally unsafe; zero-copy is path-specific |
| NVMe FUA | Requires command data/metadata to reach nonvolatile media before completion | No implied ordering with other commands |
| NVMe Flush | Commits completed writes before Flush submission | Must wait for completion; filesystem/device must actually issue it |

Use `statx(2)` with `STATX_DIOALIGN` (Linux 6.1+) to inspect direct-I/O memory/offset alignment;
support varies by filesystem. NVMe logical block sizes are powers of two and deployments vary
between 512 B and 4 KiB sectors; do not hardcode 4096 B without probing and testing.

## Group commit and hardware capacity

Group commit batches many records into fewer flush operations. Per shard:

```text
rate_per_shard = append_rate_per_s / shards
required_records = ceil(rate_per_shard * flush_latency_ms / 1000)
required_bytes = required_records * (payload_bytes + header_bytes + checksum_bytes)
required_flushes_per_s = shards * 1000 / flush_latency_ms
```

Example: 10,000,000 records/s across 1,024 shards with a 1 ms window gives 9.765625 records/shard,
10 records after ceiling, and 1,024,000 aggregate flushes/s. That is arithmetic, not proof a device
sustains it. Measure p99 flush latency, throughput under concurrency and cache behavior on target
hardware. Note that 1 ms queueing delay is exposed when ACK waits for flush; 256 KiB byte
thresholds may be irrelevant when per-shard rate produces only a few KiB per millisecond.

## Replication is not local durability

- Raft commits current-term entries by majority and requires persistent term/vote/log state before
  responses that depend on it. Old-term entries are not committed by counting replicas alone.
- Kafka `acks=all` waits for all current in-sync replicas, not a fixed majority. If ISR shrinks,
  `acks=all` can acknowledge with very few replicas unless `min.insync.replicas` enforces a floor.
- Kafka's default `flush.messages`/`flush.ms` do not periodically fsync; replication and OS flush
  are the normal durability path. A follower "log append" into page cache is not automatically
  power-loss durable.
- If the failure model includes power loss/device cache loss, each counted replica must reach a
  declared nonvolatile primitive (or its acknowledged durable protocol) before its ACK is counted.

## Practical review questions

- Which storage primitive completes before ACK, and on which replicas?
- Does the target filesystem/device honor `O_DIRECT` alignment and flush semantics?
- Are writes serialized per log stream, or can io_uring completions reorder them?
- Is a new segment file directory entry fsynced when needed?
- What is the measured p99 flush latency and sustained flush rate?
- What happens on write failure after sequence reservation and before ACK?
- Is CRC32C coverage circular, and is CRC being used as security? (CRC is not a MAC.)
