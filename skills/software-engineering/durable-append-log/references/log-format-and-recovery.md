# Log Format, Checksums, Recovery, Sequences and Dedup

## Record framing

A deterministic record contract should name:

- fixed header fields and byte order;
- record length and payload length, with bounds checks before allocation/read;
- checksum algorithm and exact covered byte range;
- maximum record size and segment rotation boundary;
- whether padding/alignment bytes are covered by the checksum;
- unknown flags/version handling.

Checksum coverage must be circularity-free. If `crc32c` is a header field, either zero-fill it
before computing/verifying (as RFC 9260 describes for SCTP CRC32c) or exclude those bytes from the
covered range. Define what happens if a hop mutates `remaining_ms` or another covered field:
recompute the checksum or keep mutable fields outside the immutable coverage.

CRC32C detects accidental corruption, not malicious tampering. At rest or across trust boundaries
use an authenticated integrity mechanism.

## Torn-tail recovery

On open/recovery, scan from the last valid checkpoint:

1. Read the header only after confirming enough bytes remain in the segment.
2. Validate version, lengths, bounds and checksum before trusting fields or allocating payload.
3. On the first invalid/incomplete tail, apply the declared policy: truncate to the last valid
   record or reject the segment. Never ignore the torn tail and continue past it.
4. Fsync the truncated file and its directory when the recovered state must survive another crash.
5. Rebuild any derived index (dedup, offsets, snapshots) from committed records or replay log.

## Sequence and failover

"Gap-free `seq`" applies to committed, published records per topic/shard. If a writer reserves a
sequence before durability and crashes, the next leader must truncate or fence uncommitted
reservations with an epoch/term and never expose them to clients as committed. Reusing a reserved
number requires fencing the old leader and proving the old reservation was not published/applied;
otherwise gaps or duplicates are observable.

## Deduplication durability

Scope dedup keys deliberately: `(topic_id, idempotency_key)` dedups within a topic. Check whether
global or tenant-level dedup is needed. At 10M events/s, a 60-second retry window is 600M keys;
size the index for peak rate × retry window, persist it or rebuild it from the durable log on
restart, and reject same-key different-payload conflicts rather than returning a stale sequence.
A bounded in-memory ring that evicts inside the retry window breaks the idempotency promise.

## Review checklist

- [ ] Header endianness, version, lengths and bounds are defined.
- [ ] Checksum algorithm and zero-fill/exclusion coverage are specified.
- [ ] Torn-tail policy truncates/rejects with checksum validation.
- [ ] Sequence reservation rollback/fencing is explicit on crash/failover.
- [ ] Dedup index covers the retry window at peak rate and survives restart.
- [ ] Retention capacity and segment rotation are sized from record bytes and rate.
- [ ] Runtime tests inject torn writes, power loss, crash during flush and failover.
