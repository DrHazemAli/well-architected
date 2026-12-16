# Ordering, Commit-Wait and Fan-Out State Machine

## Ordering scopes

| Scope | Mechanism | Guarantee and cost |
|---|---|---|
| Per-topic single shard | Single fenced writer + monotonic committed `seq` | Total order for that topic/shard; no clock wait; one core/partition ownership |
| Ephemeral single shard | Best-effort ticks/coalescing | No durability or gap-free promise; stale ticks dropped |
| Cross-shard durable transaction | Bounded clock interval + commit-wait | External order only for writes that actually execute wait; requires bounded clock |
| Causal metadata | HLC/logical clocks | Happens-before and snapshots; not bounded UTC or real-time total order |

Never claim global total order from shard sequence numbers or from a wall clock without a bounded
uncertainty protocol. `ordering.cross_shard: none` plus `claims_total_order: true` is rejected by
the deterministic check; writes that skip an optional wait must be documented as weaker.

## Bounded-uncertainty commit-wait

Use `bounded-uncertainty-clock` for full details. Key math:

- Interval `[earliest, latest]`, width `latest - earliest`, half-width `ε = width / 2`.
- If commit timestamp is `latest` (conservative), wait until `now().earliest > commit_ts`; from the
  read time this is roughly the full width (`2ε`), not `ε`.
- If commit timestamp is `midpoint`, minimum wait is roughly `ε`.
- For a sealed batch, `batch_s = max(latest_ns)` across the batch is valid only when all samples
  share the same absolute bounded time base and writers/readers honor the rule. Release all batch
  commits after `earliest > batch_s`; do not sleep per event.
- Clock source bound: chrony tracking estimate is `|system_time_offset| + root_dispersion +
  0.5*root_delay` under stratum-1 assumptions; it is not a PTP hardware error bound. PTP hardware
  bound must be measured/exposed separately (AWS EC2 exposes `phc_error_bound`).
- Fail closed on unknown/disrupted/unsynchronized/stale/leaping states; 10 ms default epsilon is
  policy, not a standard. TrueTime is Google's system; TrueClock is not a standard equivalent.
- Overlap commit-wait with replication only if you can prove the overlap in your latency/ordering
  argument. Optional wait = weaker guarantee.

## Little's Law and parked memory

Little's Law `L = λW` holds under finite means and stationarity/ergodicity conditions; bursts
need peak analysis. `λ_xshard × 2ε` covers only commit-wait residency, not all parked bytes.
Total residence includes:

```text
W ≈ W_queue + W_batch + W_durable/quorum + W_commit_wait + W_output_buffer
L_shard = λ_shard × W_shard
```

At 10M/s and ε = 10 ms, commit-wait-only residency is 10M × 0.02 = 200,000 events = 102.4 MB at
512 B payload. Add average/worst batch window (0.5–1 ms adds 5,000–10,000 events, 2.56–5.12 MB)
plus queueing, replication and fan-out buffers. Size the hard slab cap from total residence and
reject new cross-shard writes before overflow.

## Fan-out and backpressure state machine

Per-connection counters: bytes, frames, durable/ephemeral queue state, coalescing map, resync state.

1. **Admission:** require `bytes + incoming <= cap_bytes` AND `frames + 1 <= cap_frames`.
2. **Below low watermark:** enqueue ephemeral and durable; start/resume writes.
3. **Between low and high:** overwrite/coalesce queued ephemeral by composite key in place; keep
   durable; do not block producer; record shed/coalesce metrics.
4. **At capacity:** durable/ephemeral cannot be admitted. Attempt terminal `RESYNC_REQUIRED` (e.g.,
   private WebSocket close or application signal/stream reset), close/reclaim immediately; never
   block the topic fan-out loop on the slow socket.
5. **Hysteresis:** resume from high to low only after drain below low; define what resumes and
   how clients resync from durable cursor.

Coalescing details:

- Only latest-state ephemeral event types may coalesce; durable events are never coalesced/dropped.
- Bound key cardinality and residency; at 60 Hz a 10M/s stream can carry 166,667 events per tick,
  or 500,000 at 20 Hz before coalescing; unique keys defeat reduction.
- Flush coalesced state before a durable frame in the user-space queue; TCP already-accepted bytes
  cannot be rewritten and in-flight bytes can be ahead. On QUIC/WebTransport, cross-stream/datagram
  ordering is not guaranteed; use same ordered stream or explicit sequencing/acks.

## Zero-gap subscription state machine

```text
attach live table -> enqueue join frames bounded
read snapshot(S, epoch) from same fenced view
transmit snapshot S on reliable ordered stream
for queued frame:
  if seq <= S: drop
  elif seq == last+1: forward; last = seq
  else: gap handling/replay/snapshot fallback
transition to live only when queue drained and cursor contiguous
overflow before/during snapshot -> abort, retry, no partial state applied
client sees epoch change -> full resync; old sequence semantics invalid
```

Replay from log when `[last+1, incoming-1]` is retained; if it predates retention or compaction,
fall back to snapshot join. Client buffers out-of-order frames only up to a fixed cap and
deduplicates replays.

## Runtime proof checklist

- Sustained load/soak at target rate and burst shape; measure CPU, memory, queue depth, p99 flush,
  egress bandwidth and backpressure/resync counts.
- Slow-reader injection for every watermark; confirm fan-out loop unaffected and memory reclaimed.
- Join churn under high topic write rate; overflow abort/retry; snapshot/compaction race; epoch
  change on failover; replay retention boundary.
- Clock state unknown/disrupted/stale/step; cross-shard commit-wait fails closed; single-shard
  traffic behavior is explicit.
- Datagram loss/reorder/duplication; stream reset; TLS/QUIC 0-RTT replay; WebSocket close handling.
