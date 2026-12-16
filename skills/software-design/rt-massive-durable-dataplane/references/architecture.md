# Architecture, Runtime and Zero-Gap Join

## Two-tier split

- **Connection gateways (edge):** terminate declared transport, shard listening sockets per worker
  thread, keep only local subscription/fan-out tables and pre-allocated frame slabs, receive one
  multiplexed stream per `(gateway, topic)` from routers, fan out via immutable ref-counted slices.
- **Durable topic routers:** own topic partitions, shard logs, dedup indexes and monotonic committed
  `seq`; one single-writer thread per shard; no global consensus across every event.
- **Partitioning:** bounded-load hashing caps node load near `ceil((1 + ε) × average)`; a hot topic
  is one key and cannot split without an explicit sub-stream/ordering decision. Provide a
  consistent/leased routing map and fenced failover; link `data-partitioning`.
- **Shared slices:** immutable ref-counting needs atomic/epoch reclamation; avoid cross-core
  refcount contention on a hot cache line. A slow socket must not pin slabs indefinitely.
- **Failover:** new leader has epoch/term, truncates/fences uncommitted log suffix, and resumes
  committed sequencing. Snapshots/events carry epoch; clients resync on epoch change.

## Thread-per-core and queues

- One event loop per pinned core; no blocking disk/network calls or locks on the shard thread.
- Cross-core communication uses bounded queues: one SPSC ring per directed pair gives `C × (C−1)`
  rings (for example 4,032 at 64 cores; 16,256 at 128), which grows quadratically and consumes
  memory. Use runtime cache-line topology for padding; ARM64 `CTR_EL0.DminLine` is
  implementation-defined.
- SPSC requires strict single producer/consumer. A socket fan-out fed by multiple router producers
  or drained by multiple threads needs per-producer SPSC + aggregator or MPSC/MPMC design.
- Specify power-of-two capacity, head/tail separation, acquire/release memory ordering, monotonic
  indices, full/empty handling and overflow policy. Padding alone is not correctness.
- Per-socket bounded queues still live at the gateway; core rings do not replace subscriber
  backpressure.

## Backpressure and coalescing

1. Define byte and frame capacity; admission requires **both** limits. Example: 64 KiB AND 128
   frames; if the buffer counts wire bytes, 512 B payload frames with 82 B pre-TLS overhead cap at
   110 whole frames, not 128. State what is counted (payload, descriptor, wire bytes).
2. Define low/high watermarks with hysteresis: below low accept ephemeral+durable; between low and
   high coalesce/overwrite ephemeral by composite key and keep durable; at capacity do not block
   the fan-out loop — emit resync/terminal close if possible, reclaim buffer and disconnect.
3. Track per-connection slow-reader events and resync rate. A terminal WebSocket close is best
   effort; use an application-level resync signal where delivery matters and another transport
   mechanism for HTTP/3/WebTransport (4008 has no meaning there).
4. Coalescing by `(topic_id, event_type, entity_id)` is only valid for latest-state ephemeral
   semantics; never coalesce durable frames or drop updates that are not idempotent/latest-only.
   Ticks (16.6667 ms / 50 ms) are approximate; unique keys at 10M/s can make tick work and state
   cardinality huge. Use bounded per-key TTL/timing-wheel and caps.
5. On a durable frame, flush pending ephemeral state ahead of it **in user space before enqueue**
   so the receiver does not see a commit followed by old coalesced state. TCP is an ordered stream
   and cannot erase bytes already accepted into kernel/in-flight; `tcp_notsent_lowat` only limits
   unsent kernel-queue bytes. `writev`/`sendmsg` can return partial writes; one serialized writer
   per socket avoids reordering (io_uring concurrent stream sends are generally unsafe).
6. On HTTP/3/WebTransport, durable frames on reliable ordered streams and ephemeral snapshots on
   unreliable datagrams do not have cross-stream ordering. A `tick_id` only drops stale datagrams
   after a newer tick is applied; it does not prove a durable commit barrier before/after a
   datagram. Use an explicit sequence/epoch/ack barrier or same ordered stream for gap-critical data.

## Zero-gap subscription protocol

1. Attach subscriber to live table first; capture live frames into a bounded per-join queue
   (`max_join_frames`, `max_join_bytes`).
2. Read a consistent snapshot stamped `snapshot_seq = S` and `epoch = E` from the same fenced
   shard/log view; clarify whether S is included or excluded.
3. Transmit snapshot on a reliable ordered stream (not an unreliable datagram).
4. Drain queue: eager-drop `seq <= S`; forward `seq > S` strictly ascending; transition to live.
5. If the queue overflows before/during snapshot, abort before applying partial state, send
   application-level `JOIN_RETRY_REQUIRED`, retain no partial snapshot, back off and retry.
6. Client gap detection: buffer bounded out-of-order frames; request `[last+1, incoming-1]` from
   the log if retained; if the range predates retention or epoch changed, redo snapshot join.
7. Rate-limit join/reconnect amplification separately from frame workers; cap snapshot memory and
   join queue time.

## Reconnect and admission

- Equal jitter is `temp = min(cap, base * 2^attempt); sleep = temp/2 + uniform(0, temp/2)`.
  `temp * uniform(0.5, 1.5)` is symmetric ±50% jitter and can exceed a hard cap unless clamped.
  Guard `2^attempt` overflow; reset attempt only after a healthy connection.
- A dedicated handshake/auth token bucket should use a **declared rate and burst depth** derived
  from measured TLS/QUIC handshake acceptance capacity. "2% of cell sockets/s" is local policy, not
  a standard; buckets start full, so burst depth allows an initial spike.
- TLS/QUIC 0-RTT has replay risks; disable early data for ingest or require replay-safe
  idempotency, durable dedup and rate limits. Prefer forward-secret resumption where needed.
- QUIC pre-validation servers must not send more than 3× received bytes; pad client Initial to at
  least 1200 B; Retry/NEW_TOKEN validate addresses but do not replace handshake capacity planning.
- `SO_REUSEPORT` is Linux-specific (same effective UID, set before bind); eBPF selection is
  steering, not fairness or drain. Draining needs an explicit steering stop and graceful close.

## Failure paths to test

- Slow subscriber reaches capacity; resync/reclaim; no fan-out loop stall.
- Join queue overflow during snapshot; retry; no partial state applied.
- Router/shard leader crash after reservation before ACK; no gap/duplicate visible; epoch bumps.
- Clock state unknown/disrupted/stale; cross-shard commits fail closed; single-shard/ephemeral
  traffic continues under declared policy.
- Torn log tail, checksum failure, corrupt wire buffer, unknown schema/flags/enum values.
- Reconnect storm handshake queue; token bucket burst; datagram loss/reorder; stream reset.
