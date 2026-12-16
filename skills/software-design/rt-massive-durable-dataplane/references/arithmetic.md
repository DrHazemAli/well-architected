# Arithmetic Baselines and Worked Numbers

All formulas are engineering baselines, not runtime proofs. State decimal vs binary units and
payload vs wire rates explicitly.

## Baseline at 10M events/s, 512 B payload

```text
λ = 10,000,000 events/s; mean global inter-arrival = 1 / λ = 100 ns (average, not burst bound)
payload bytes/s = 10,000,000 * 512 = 5,120,000,000 B/s = 5.12 GB/s decimal
                 = 5.12e9 / 2^30 = 4.768371582 GiB/s
payload Gbit/s  = 5.12e9 * 8 / 1e9 = 40.96 Gbit/s decimal (38.147 Gibit/s)
```

A 10GbE/25GbE/40GbE link cannot carry 40.96 Gbit/s payload after framing; choose nominal link
capacity plus headroom after wire overhead, ACKs/retransmits and utilization targets.

## Wire arithmetic (TCP/TLS/WebSocket)

Unmasked server-to-client WebSocket frame header for 512 B payload is 4 B (2 B base + 2 B
extended length because 126 <= 512 <= 65,535). With IPv4 20 B, TCP 20 B (no options), Ethernet
header 14 B, FCS 4 B, nominal IPG 12 B, preamble 7 B + SFD 1 B:

```text
overhead = 4 + 20 + 20 + 14 + 4 + 12 + 7 + 1 = 82 B
frame = 512 + 82 = 594 B
10M frames/s = 594 * 10,000,000 * 8 / 1e9 = 47.52 Gbit/s (pre-TLS)
TLS 1.3 AES-GCM unpadded: 5 B header + 1 B inner content type + 16 B tag = 22 B
with TLS = 616 B -> 49.28 Gbit/s (one frame per TLS record)
```

Notes:

- The earlier 21 B TLS claim omits the 1 B inner content type; correct unpadded AES-GCM is 22 B.
  Padding or other AEAD algorithms change overhead; max TLSCiphertext length is 16,640 B.
- TCP options/timestamps add bytes; VLAN tags, IPv6, PPPoE etc. change headers.
- IFG is nominally 12 B (96 bit times) but receiver minimum can shrink at 1G/10G; preamble/SFD and
  FCS are physical-layer overhead. FEC/line coding/serialization/switch/NIC add delay.
- Batching/record packing amortizes TCP/IP/Ethernet/TLS headers; ACKs, retransmits, TLS padding
  and segmentation add load. One-event-per-packet is worst case, not the only design.
- QUIC/HTTP3/WebTransport do NOT use TLS record framing; model QUIC packet protection/streams
  separately and do not add the TLS record 22 B to a QUIC wire budget.

## CPU budget

```text
available_ns_per_event = cores * 1e9 / events_per_s
at 10M/s and N=1000: 100,000 ns = 100 us/event at 100% aggregate occupancy
at 50% headroom/occupancy: 50 us/event
```

Excludes kernel networking, TLS crypto/handshakes, disk I/O, GC/page faults, retries and fan-out.
A hot shard pinned to one writer core cannot borrow average headroom from other cores.

## Group commit and storage capacity

```text
shards = P; per_shard_rate = events_per_s / P
required_records = ceil(per_shard_rate * flush_latency_ms / 1000)
record_bytes = payload_bytes + header_bytes + checksum_bytes
required_batch_bytes = required_records * record_bytes
required_flushes_per_s = P * 1000 / flush_latency_ms
average_events_per_batch = events_per_s / required_flushes_per_s
```

At 10M/s, P = 1,024, 1 ms window:

```text
per_shard_rate = 9,765.625 events/s
required_records = ceil(9.765625) = 10
required_flushes_per_s = 1,024 * 1,000 = 1,024,000 (aggregate, not one device)
average_events_per_batch = 9.765625
```

1,024,000 durable flushes/s is an arithmetic consequence of choosing 1,024 independent shard
windows; it is not proof one NVMe device or shared array can sustain it. Measure p99 flush latency,
parallelism and device flush capacity; 1 ms queueing latency is exposed when ACK waits for flush.
At 540 B/record, per-shard batch is ~5.4 KB, so a 256 KiB batch byte threshold may never trigger
before the 1 ms timer. Backend framing/alignment/fsync/FUA/Flush belong to `durable-append-log`.

## Retention

```text
retained_bytes_per_shard = (events_per_s / shards) * record_bytes * retention_s
```

At 10M/s, 1,024 shards, 540 B/record, 60 s retention: ~316,406,250 B (~316 MB) per shard; 3,600 s
needs ~18.98 GB per shard. Dedup index memory is separate and must cover the retry window at peak
rate (60 s at 10M/s is 600M keys; 32 B/entry is ~19.2 GB aggregate before index overhead).

## Per-connection memory and watermarks

```text
10,000,000 sockets * 65,536 B = 655,360,000,000 B = 655.36 GB decimal
                              = 610.3515625 GiB binary
```

This counts only the per-socket payload/ref buffer at full cap; exclude socket metadata, kernel
send buffers, TLS state, queued join data, dedup indexes, slabs and allocator overhead. If 50% of
byte cap is intended, `0.5 * 65,536 = 32,768 B = 32 KiB`; 50% of 128 frames is 64 frames. If the cap
counts wire bytes, 128 × 594 = 76,032 B exceeds 64 KiB, so only 110 whole frames fit before the
byte cap. Define whether limits are AND (must satisfy both) and state units.

## Fiber latency

For single-mode fiber `n ≈ 1.468`, `v = c / n ≈ 204,218,296 m/s`:

```text
10 km one-way propagation = 10,000 / v ≈ 48.967 us ≈ 49 us
round trip for 10 km one-way separation (20 km fiber) ≈ 97.934 us ≈ 98 us
```

The ~98 us figure is round-trip, not 10 km one-way. It excludes transceiver, serialization,
switching, NIC and processing delays; actual refractive index depends on fiber/wavelength. Never
run global consensus across every event at 10M/s; scope strict order to a topic/shard.

## Reconnect, token bucket and jitter

A token bucket has explicit sustained rate and burst depth; RFC 2698 describes refill behavior, not
a universal 2% rule. A bucket started full allows an initial burst up to its depth. A policy
`0.02 × cell_socket_capacity/s` drains a full cell in 50 s absent bursts (e.g. 20,000/s for 1M
sockets) and must be derived from measured TLS/QUIC handshake acceptance capacity.

Equal jitter:

```text
temp = min(cap, base * 2^attempt)
sleep = temp / 2 + uniform(0, temp / 2)   # this is Equal Jitter
```

`temp * uniform(0.5, 1.5)` is symmetric ±50% jitter, not Equal Jitter, and can reach 1.5 × cap if
the cap is applied before jitter. Clamp the final sleep to the hard cap or rename the policy.
Guard `2^attempt` overflow and reset attempt only on a healthy connection.

## Little's Law

`L = λW` is an average relation under stationarity/ergodicity conditions, not a burst bound.
Cross-shard commit-wait parked events alone at λ_xshard = 10M/s and ε = 10 ms (`2ε = 20 ms`) are
`10M * 0.02 = 200,000 events`, or 102.4 MB at 512 B payload. Add batch wait (average ~0.5 ms for a
1 ms window = 5,000 events / 2.56 MB; worst 1 ms = 10,000 events / 5.12 MB), replication/queueing
and output buffers to get the memory cap.

## Common arithmetic mistakes

- Calling 655.36 GB "GiB" (it is 610.3515625 GiB).
- Calling payload Gbit/s "wire rate" or forgetting TLS/TCP/IP/Ethernet/WS headers.
- Omitting the 1 B TLS 1.3 inner content type (21 B vs 22 B) or using TLS overhead for QUIC.
- Treating 78 B as including the WebSocket header (594 = 512 payload + 4 WS + 78 network/Ethernet).
- Forgetting `ceil` for batch records (9.765625 events requires 10-record capacity).
- Treating 1,024,000 aggregate flushes/s as proven device capability.
- Using `L = λ*2ε` as the whole parked-memory cap and omitting batch/queue/replication latency.
- Treating `root_delay/2 + root_dispersion` as a full system clock bound (see `bounded-uncertainty-clock`).
- Confusing Kafka ISR `acks=all` with a fixed majority quorum.
