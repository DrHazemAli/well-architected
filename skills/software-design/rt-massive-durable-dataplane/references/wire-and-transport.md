# Wire Envelope and Transport Contract

## Envelope validation

A binary envelope (FlatBuffers, Cap'n Proto, SBE or custom fixed header) must validate untrusted
bytes before reading fields or allocating:

- total buffer length, minimum header length, exact `payload_len` boundary and max message size;
- checked integer arithmetic for offsets/lengths; no overflow on offset + length;
- alignment/offset monotonicity for fixed/zero-copy layouts, range overlap rules;
- verifier depth/table/segment traversal limits for FlatBuffers/Cap'n Proto; use generated
  verifiers where available (default generated accessors may not verify untrusted offsets);
- schema version compatibility, unknown/reserved flags/enums, retired event_type reuse policy;
- CRC/integrity verification before acting on any parsed field; never allocate from an untrusted
  length before bounds checking.

Suggested field contract (define width/endianness explicitly for flags too):

| Field | Rules |
|---|---|
| `schema_version: u16` | Reject unknown versions deterministically or apply explicit compatibility rules |
| `durability: u8` | Fixed enum; unknown rejected; drives barrier/ACK/drop semantics |
| `event_type: u16` | Registry; retired values never reused |
| `flags: u8` | Reserved bits rejected or explicitly ignored; bit 0 compressed, bit 1 cross_shard, bit 2 snapshot_barrier |
| `remaining_ms: u16` | Max 65,535 ms; guard subtraction/overflow; see deadline warning below |
| `topic_id: u128` | One canonical byte order and stable routing key; avoid low-bit-only hashing |
| `seq: u64` | 0 for ephemeral; committed durable sequences gap-free per topic; carry epoch/term on failover |
| `clock_earliest/latest: i64` | Nanoseconds in one common absolute bounded base for cross-shard; 0 otherwise; validate `earliest <= latest` and i64 range |
| `idempotency_key: u128` | Non-zero on client durable writes; define scope, generation, collision and conflict payload behavior |
| `crc32c: u32` | Zero-fill field or exclude it from coverage; define byte order; recompute after mutable header changes; not a MAC |
| `payload_len: u32` + payload | Bounds before allocation; binary payload no UTF-8 assumption |

**TTL warning:** host-local `CLOCK_MONOTONIC` values are not comparable across hosts, and per-hop
monotonic subtraction misses network transit and other queue time. Carry an absolute deadline in a
common bounded time base or pre-decrement a worst-case per-hop/network budget. Validate expiry
before enqueue and transmit; recompute CRC if `remaining_ms` is covered.

## Transport facts and traps

### WebSocket / TCP / TLS (RFC 6455, 8446)

- Base frame header 2 B; extended payload length 0/2/8 B for <=125 / <=65535 / larger; masking key
  4 B only when masked. Server-to-client frames are unmasked; client-to-server frames are masked
  with a fresh unpredictable 32-bit key. Server-masked frames are a protocol error.
- Close code ranges: 1000-2999 protocol/extension reserved; 3000-3999 IANA/library registered;
  4000-4999 **private use and cannot be registered**. Do not send 1004, 1005, 1006 or 1015 in a
  Close frame. `4008` is private-use only; it is not a standard resync code and does not exist for
  WebTransport.
- TLS 1.3 plaintext fragment <= `2^14` (16,384) B; ciphertext length <= `2^14 + 256` (16,640) B;
  AEAD expansion <= 255 B. Unpadded AES-GCM adds 5 B record header + 1 B inner content type +
  16 B tag = **22 B per record**, not 21. Padding increases overhead.
- TLS 0-RTT has no inherent replay guarantee and is not forward secret; HTTP/3 also requires
  anti-replay. Disable early data for ingest or enforce durable idempotency/replay controls.
- TLS records can pack multiple WebSocket frames, amortizing overhead; the unbatched 512 B example
  assumes one frame per record.

### QUIC / HTTP/3 / WebTransport

- RFC 9000 QUIC runs over UDP with TLS 1.3 handshake, streams, flow control and connection
  migration. Different streams have no ordering between them. 0-RTT has replay considerations.
- Before validating a client address a server must not send more than 3× bytes received; clients
  pad Initial UDP datagrams to at least 1200 B. Retry (one retry, invalid token closes with
  `INVALID_TOKEN`) and NEW_TOKEN (future connections; unique/expiring/unlinkable) validate
  addresses. Tokens need integrity/rotation; anti-amplification is not handshake rate limiting.
- RFC 9114 HTTP/3 maps HTTP semantics onto QUIC; a blocked stream does not stall other streams;
  QPACK replaces HPACK.
- RFC 9221 QUIC DATAGRAM frames are unreliable, not retransmitted, congestion-controlled, have no
  flow-control credit and have no ordering relative to streams or other datagrams.
  `max_datagram_frame_size` defaults to 0 (unsupported) until negotiated.
- RFC 9297 is **HTTP Datagrams and the Capsule Protocol**, for HTTP extensions, not WebTransport.
- WebTransport over HTTP/3 is `draft-ietf-webtrans-http3-17` (published 2026-11-02) as of
  2026-12-16, still an Internet-Draft. It provides uni/bi streams + datagrams multiplexed on an
  HTTP/3 connection; do not call it an RFC.
- Do not apply TCP/TLS record framing arithmetic to QUIC/WebTransport. QUIC has packet protection,
  packet number, header protection, AEAD tag, UDP/IP and possible coalescing; model the actual
  packet/stream stack separately. Snapshots and gap-critical events belong on reliable streams.

### Framing arithmetic (TCP/TLS/WebSocket)

For 512 B payload, IPv4 20 B, TCP 20 B (no options), Ethernet header 14 B, FCS 4 B, nominal IPG
12 B, preamble 7 B + SFD 1 B (8 B total), WebSocket unmasked header 4 B:

```text
pre-TLS = 512 + 4 + (20 + 20 + 14 + 4 + 12 + 7 + 1) = 594 B
47.52 Gbps at 10M frames/s
TLS 1.3 unpadded AES-GCM = +22 B -> 616 B -> 49.28 Gbps (one frame per TLS record)
```

These are nominal sender observations, not hard line-rate guarantees. TCP options/timestamps add
bytes, receiver IFG may shrink at some Ethernet speeds, FEC/line coding/serialization/switch/NIC
add delay, and ACKs/retransmits/padding/batching change effective throughput. State every
assumption; `scripts/wire_contract.py` checks the declared framing fields and rejects the TLS
overhead 21 B mistake and wrong WebSocket header length.

## Wire validation checklist

- [ ] Version/endianness/flags/max-size/bounds/overflow validation before reading/allocating.
- [ ] Checksum zero-fill/exclusion rule; no circular CRC coverage; recompute after mutation.
- [ ] TTL uses a common bounded time base or explicit worst-case budget, not cross-host monotonic.
- [ ] Protocol claims distinguish RFC 6455/8446/9000/9114/9221/9297 and WebTransport draft.
- [ ] WebSocket masking/close codes; TLS record limits/0-RTT; QUIC datagrams/HTTP3 deps checked.
- [ ] Framing assumptions state IPv4/TCP options, Ethernet/FCS/IFG/preamble, WS header, TLS record
      packing; QUIC/WebTransport budget modeled separately.
- [ ] Runtime tests capture corrupt buffers, wrong versions, invalid close codes, 0-RTT replay,
      datagram loss/reorder and protocol conformance.
