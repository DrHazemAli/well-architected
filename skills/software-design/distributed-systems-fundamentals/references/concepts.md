# Distributed systems concepts

Concise definitions to use in design reviews. Each section ends with what to write down in the
design. Quorum arithmetic is checked by `scripts/quorum_calc.py`.

## Failure model

- **Crash-stop / crash-recover**: a node stops, and may come back with its durable state.
- **Omission and delay**: messages are lost or arrive late; a slow node is indistinguishable from
  a dead one within any finite timeout.
- **Pauses**: garbage collection, VM migration or CPU starvation can stop a process for seconds
  while it still believes it holds a lease.
- **Network partition**: two groups of nodes cannot reach each other while both keep running.

Write down: which of these the design tolerates, and the timeout that turns "slow" into "failed".

## Consistency models (strongest to weakest, simplified)

| Model | A read returns… | Typical mechanism |
|---|---|---|
| Linearizable | The value of the latest completed write, as if there were one copy | Single leader with consensus, or quorum reads that also repair before returning |
| Causal | Values that respect cause and effect (a reply is never seen before its question) | Dependency tracking, vector clocks |
| Read-your-writes (session) | At least the client's own earlier writes | Sticky sessions, session tokens, reading from the leader |
| Monotonic reads (session) | Never an older value than one the client already saw | Sticky replica or version tokens |
| Eventual | Some value; replicas converge if writes stop | Asynchronous replication, anti-entropy |

During a network partition a replicated system must either refuse some requests or give up
linearizability for them (the CAP trade-off). Outside partitions the trade is latency against
consistency: waiting for more replicas costs time.

Write down: the model each data set needs and where a weaker model is accepted.

## Quorums

With N replicas, a read waits for R and a write for W acknowledgements.

| N | R | W | R + W > N | W > N/2 | Reads survive | Writes survive |
|---|---|---|---|---|---|---|
| 3 | 2 | 2 | yes | yes | 1 down | 1 down |
| 3 | 1 | 3 | yes | yes | 2 down | 0 down |
| 3 | 1 | 1 | no | no | 2 down | 2 down |
| 5 | 3 | 3 | yes | yes | 2 down | 2 down |
| 5 | 2 | 4 | yes | yes | 3 down | 1 down |

Overlap is necessary for "reads see the latest completed write", not sufficient for
linearizability: concurrent writes, timestamp conflict resolution, sloppy quorums and partially
applied writes can still produce anomalies.

## Time and ordering

- **Wall clock** (time of day): can jump backwards or forwards when synchronised. Do not measure
  durations with it and do not compare it across machines to decide order.
- **Monotonic clock**: only moves forward on one machine. Use it for timeouts and durations.
- **Lamport clock**: a counter incremented on every event and set to `max(local, received) + 1`
  on receipt. If A happened before B, then `L(A) < L(B)`. The converse does not hold, so it
  cannot detect concurrency. Pair it with a node id for a total order.
- **Vector clock**: one counter per node. Comparing two vectors tells whether one version
  descends from the other or whether they are concurrent and need merging.
- **Single sequencer**: a log offset, partition offset or database sequence gives a total order
  for everything that passes through it, with no clocks.

Write down: for each ordering-sensitive flow, which sequencer or clock provides the order.

## Delivery semantics and idempotency

- **At-most-once**: send once, never retry; messages can be lost.
- **At-least-once**: retry until acknowledged; messages can be duplicated.
- **Effectively once**: at-least-once delivery plus idempotent processing (deduplicate by a
  stable key, or make the operation naturally idempotent, such as "set status to SHIPPED").

An idempotency key identifies the logical operation, is created once by the originator and is
reused by every retry. Store the outcome with the effect in one transaction and keep it longer
than the longest retry, redelivery or replay window.

## Consensus, leases and fencing

- **Consensus** lets a group agree on one value or one ordered log despite failures. Majority
  protocols (Raft, Multi-Paxos) need a majority of members up: 2f + 1 members tolerate f failures.
- **Leader leases** let one node act alone for a time. Because of pauses and clock drift, a lease
  is a hint, not a guarantee.
- **Fencing tokens** close that gap: each lease grant carries a number that only grows, and the
  resource rejects requests with a number lower than the highest it has seen.

Write down: every "only one" requirement (one leader, one scheduler, one writer per key) and
the consensus-backed component plus fencing that enforces it.
