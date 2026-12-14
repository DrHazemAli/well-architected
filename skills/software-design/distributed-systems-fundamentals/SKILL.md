---
name: distributed-systems-fundamentals
description: >-
  Explains and applies the fundamentals that every multi-node design depends on: partial failure
  and timeouts, replication with read and write quorums (N, R, W), consistency models, physical
  versus logical clocks (Lamport, vector), ordering, idempotency and deduplication, leases and
  fencing tokens, and majority consensus (Raft, Paxos) at the concept level, with a deterministic
  calculator that checks quorum overlap and failure tolerance. Use when the user asks about
  quorums, "R + W > N", replication factor, consistency levels such as QUORUM or ONE, stale reads,
  split brain, clock skew, last-write-wins, Lamport or vector clocks, exactly-once, idempotency,
  leader election or consensus, or why a distributed system lost or duplicated data.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "distributed systems, quorum, replication, consistency, clocks, lamport clock, vector clock, ordering, idempotency, consensus, raft, fencing token"
---

# Distributed Systems Fundamentals

A distributed system is one where a node you cannot see can fail, pause or fall behind, and the
network between you can drop, delay, duplicate or reorder messages. Good designs state their
assumptions instead of hoping: which replicas must answer before a read or write counts, what
order events are guaranteed to have, what happens when a message arrives twice, and how many
failures the system survives. The numbers behind those statements (quorum sizes, failure
tolerance) are arithmetic, so check them with a tool rather than intuition.

## When to use

- Choosing a replication factor and read/write consistency levels for a replicated store.
- Explaining or fixing stale reads, lost updates, duplicates or "split brain".
- Deciding how to order events across nodes (timestamps, sequence numbers, logical clocks).
- Making an operation safe to repeat after a timeout or a redelivery.
- Deciding whether a problem needs consensus (a single leader, a lock, a unique sequence).

## When not to use

- Timeouts, retries, circuit breakers on a call path: use `resilience-patterns`.
- Outbox, inbox, sagas and dead-letter queues: use `reliable-messaging`.
- Choosing partition keys and rebalancing shards: use `data-partitioning`.
- Replicating data across regions with RPO/RTO targets: use `multi-region-data`.
- High-level component diagrams and capacity sketches: use `system-design`.

## Core principles

1. **Assume partial failure.** A timeout tells you that you did not get an answer, not that the
   operation failed. The remote side may have done the work, may still be doing it, or may never
   have received the request. Design every remote write for that ambiguity.
2. **Quorums must overlap for the guarantee you claim.** With N replicas, R read acknowledgements
   and W write acknowledgements, reads see the latest completed write only when R + W > N, and
   two writes cannot both succeed on disjoint replicas only when W > N/2. Anything less is a
   deliberate trade of consistency for latency or availability.
3. **Count failures per failure domain, not per node.** Three replicas in one rack survive zero
   rack failures. An acknowledged write is safe from the loss of one zone only when W is larger
   than the number of replicas in the biggest zone.
4. **Do not order events by wall clocks across nodes.** Physical clocks drift and jump. Use a
   single sequencer (a log, a database sequence, a partition offset) or logical clocks: Lamport
   clocks give a total order consistent with causality; vector clocks also detect concurrency.
5. **Make every effect idempotent.** Networks and brokers redeliver. Give each logical operation a
   stable key, store the outcome per key together with the effect, and return the stored outcome
   on repeats. "Exactly-once" in practice means at-least-once delivery plus idempotent effects.
6. **Use consensus for "exactly one".** A single leader, a lock, a unique counter or a committed
   configuration needs a majority-based protocol (Raft, Paxos, or a service built on one).
   2f + 1 members tolerate f failures; an even member count adds cost without adding tolerance.
7. **Leases expire; fence them.** A lock holder can pause (GC, VM migration) past its lease. Pass a
   monotonically increasing fencing token with every write and have storage reject older tokens.

## Workflow

1. **Write down the guarantees the business needs** for each data set: must a read see the latest
   write? Can two writers conflict? How many node and zone failures must reads and writes survive?
   Can the data be stale for seconds?
2. **Describe the store.** Replication factor, read and write consistency levels, and how replicas
   spread across zones, in the format of `assets/examples/stores-strong.yaml`, with the
   guarantees from step 1 under `requires`.
3. **Run the calculator.** `python3 scripts/quorum_calc.py stores.yaml`, or for a quick answer
   `python3 scripts/quorum_calc.py --n 3 --r quorum --w quorum --require reads-see-latest-write`.
   Fix every FAIL by changing R, W, N or replica placement, or by relaxing the requirement in
   writing.
4. **Check what quorums do not cover.** Sloppy quorums and hinted handoff, timestamp-based conflict
   resolution, and writes that failed after reaching some replicas can still return stale or
   reverted values (see Sharp edges). Decide per data set whether that is acceptable.
5. **Choose an ordering mechanism.** One partition or log per entity when order matters; logical
   or vector clocks when nodes must merge histories; never cross-node wall-clock comparison.
6. **Make writes idempotent.** Define the idempotency key per logical operation, where the outcome
   is stored, and how long keys are kept (longer than any retry or redelivery window).
7. **Use consensus where you need a single owner**, and fence every write made under a lease.
8. **Verify.** Re-run the calculator in CI against the configuration you deploy; prove behaviour
   under partitions and pauses with fault injection (`resilience-testing`).

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Reads must see the latest acknowledged write | R + W > N, for example QUORUM/QUORUM with N = 3 | Every read quorum then shares a replica with every write quorum |
| Writes must stay available during an outage and staleness is acceptable | Small W (ONE) and read repair or anti-entropy | Fewer acknowledgements needed, at the cost of stale reads |
| Reads dominate and must be fast | R = 1, W = N (read one, write all) | Overlap holds, but a single replica down blocks writes |
| You must survive the loss of a zone | One replica per zone and W > replicas in the largest zone | Otherwise a zone can hold every acknowledgement of a write |
| Order matters for one entity | Route all its events through one partition or log | A single sequencer gives a total order without clocks |
| Nodes accept writes independently and must merge | Vector clocks or application-level merge (CRDT-style) | Detects concurrent updates instead of silently dropping one |
| Exactly one actor may act (leader, lock, job owner) | Consensus-backed lease plus fencing tokens | Majority agreement plus rejection of stale holders |
| You need N for a consensus group | An odd number: 3 tolerates 1 failure, 5 tolerates 2 | 4 members still tolerate only 1 |

## Examples

### Checking quorum settings

```text
$ python3 scripts/quorum_calc.py assets/examples/stores-weak.yaml
FAIL: 2 of 2 store(s) miss a requirement: inventory, ledger
inventory (N=3, R=1 [one], W=1 [one])
  read/write overlap  R+W>N : no (2 vs 3; at least 0 replica(s) in common)
  ...
  [FAIL] reads-see-latest-write: R + W = 2 <= N = 3; raise R or W so that R + W >= 4
ledger (N=4, R=3 [3], W=2 [2])
  ...
  domain failures tolerated : reads 0, writes 1 of 2 domains; acknowledged write survives one domain loss: no (largest domain holds 2)
  [FAIL] domain-failures-reads: reads survive loss of 0 failure domain(s) (largest first); required 1
  [FAIL] no-concurrent-write-quorums: 2W = 4 <= N = 4; use W >= 3
  [FAIL] write-survives-domain-loss: W = 2 <= 2 replicas in the largest domain; W acknowledgements can all come from one domain
```

```text
$ python3 scripts/quorum_calc.py --n 5 --r 2 --w 4
RESULT: 1 store(s), no requirements declared
store (N=5, R=2 [2], W=4 [4])
  read/write overlap  R+W>N : yes (6 vs 5; at least 1 replica(s) in common)
  write/write overlap 2W>N  : yes (8 vs 5)
  node failures tolerated   : reads 3, writes 1 (a majority-consensus group of 5 tolerates 2)
```

### Lamport clock (Python)

```python
class LamportClock:
    """Logical clock: orders events consistently with causality, not with wall time."""

    def __init__(self) -> None:
        self.time = 0

    def tick(self) -> int:  # local event or send
        self.time += 1
        return self.time

    def receive(self, remote_time: int) -> int:  # merge on message receipt
        self.time = max(self.time, remote_time) + 1
        return self.time

a, b = LamportClock(), LamportClock()
sent = a.tick()             # 1
b.tick(); b.tick()          # 2
print(b.receive(sent))      # 3: max(2, 1) + 1
# For a total order, compare (time, node_id).
```

### Idempotent effect with a stored outcome (Go)

```go
type Store struct {
	mu      sync.Mutex
	results map[string]string // in production: a table with a unique key, same transaction as the effect
	balance int
}

var ErrConflict = errors.New("idempotency key reused with a different request")

func (s *Store) Apply(req Request) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if prev, ok := s.results[req.Key]; ok {
		if prev != fmt.Sprintf("debited %d", req.Amount) {
			return "", ErrConflict
		}
		return prev, nil // a retry or redelivery: return the first result, do not apply again
	}
	s.balance -= req.Amount
	result := fmt.Sprintf("debited %d", req.Amount)
	s.results[req.Key] = result
	return result, nil
}
```

Applying `{Key: "order-42-debit", Amount: 30}` three times debits once (balance 100 → 70);
reusing the key with a different amount returns `ErrConflict`.

### Fencing token (TypeScript)

```typescript
class FencedStore {
  private highest = 0;
  private value = "";

  write(token: number, value: string): boolean {
    if (token < this.highest) return false; // stale lease holder
    this.highest = token;
    this.value = value;
    return true;
  }
}
// write(34, "A") -> true; write(35, "B") -> true; write(34, "late A") -> false
```

## Patterns and anti-patterns

```text
✅ Do: QUORUM reads and writes (or R + W > N) for data whose readers must see the latest write.
❌ Don't: ONE/ONE "for speed" on balances or inventory, then add caches to hide the stale reads.

✅ Do: one replica per zone and W > replicas in the largest zone.
❌ Don't: RF 3 with two replicas in one zone; a zone outage can take every acknowledged copy.

✅ Do: order an entity's events by a sequence from one partition, log or database.
❌ Don't: sort events from different hosts by their wall-clock timestamps.

✅ Do: a client-generated idempotency key stored with the effect, checked on every attempt.
❌ Don't: "we use exactly-once delivery, so duplicates cannot happen".

✅ Do: 3 or 5 members in a consensus group, spread across failure domains.
❌ Don't: 2 or 4 members; an even count adds a node without adding failure tolerance.

✅ Do: fencing tokens on every write made by a lease holder.
❌ Don't: trust that a process holding a lock still holds it after a pause.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `quorum-calc` | `python3 scripts/quorum_calc.py STORES.yaml [--json]` or `--n N --r R --w W [...]` | Read/write overlap (R + W > N), write/write overlap (W > N/2), node and failure-domain tolerance for reads and writes, whether an acknowledged write survives a domain loss, against declared requirements | Linearizability; behaviour of sloppy quorums, hinted handoff, read repair or timestamp conflict resolution; per-datacenter levels (LOCAL_QUORUM, EACH_QUORUM); that the file matches the deployed configuration |

Exit codes: 0 every declared requirement met (or none declared, output starts with `RESULT:`),
1 a requirement is not met, 2 invalid input. Run it in CI next to the keyspace or cluster
definition. Ordering, idempotency and fencing are proven with tests and fault injection, not by
this tool.

## Checklist

- [ ] Each data set states whether reads must see the latest write and how many node and zone failures it must survive.
- [ ] `quorum_calc.py` passes for every store with those requirements declared.
- [ ] Replicas are spread so that W exceeds the replicas in the largest failure domain where writes must survive a domain loss.
- [ ] No cross-node ordering relies on wall-clock timestamps.
- [ ] Every remote write has an idempotency key whose outcome is stored with the effect.
- [ ] Single-owner roles use consensus-backed leases and fencing tokens.
- [ ] Consensus groups have an odd number of members across failure domains.

## Sharp edges

- **Sloppy quorum** — symptom: stale reads although R + W > N. Cause: during failures the store
  accepts writes on substitute nodes (hinted handoff), so the read and write sets need not
  overlap on the "home" replicas. Fix: know whether your store does this and disable it where
  strict overlap matters.
- **Last-write-wins with skewed clocks** — symptom: an update silently disappears. Cause:
  conflicts resolved by timestamp keep the write with the larger clock value, not the later one.
  Fix: conditional writes (compare-and-set on a version), or merge logic for concurrent updates.
- **Failed write that partly landed** — symptom: a write reported as failed appears later. Cause:
  it reached fewer than W replicas, then spread by repair. Fix: treat a failed write as "unknown"
  and retry it idempotently.
- **Even-sized clusters** — symptom: four nodes, still down after two failures. Cause: majority of
  4 is 3. Fix: 3 or 5 members, or a witness in a third domain.
- **Idempotency keys that expire too early** — symptom: duplicates after long retries or replays.
  Cause: key retention shorter than the redelivery window. Fix: retain keys longer than the
  longest retry, redelivery or replay window.

## Related skills

- `resilience-patterns` — timeouts, retries and idempotent retries on a call path.
- `reliable-messaging` — outbox, inbox, sagas and dead-letter queues.
- `data-partitioning` — partition keys, hashing and rebalancing.
- `multi-region-data` — replication and consistency across regions.
- `consistency-models` — naming and verifying the consistency model itself.
- `system-design` — overall architecture and trade-offs.

## Reference files

| File | Read it when |
|---|---|
| [references/concepts.md](references/concepts.md) | You need the longer explanation of consistency models, clocks, delivery semantics and consensus |
| [assets/examples/stores-strong.yaml](assets/examples/stores-strong.yaml) | You write a stores file for the calculator |

## Sources

- [Amazon's Dynamo (paper text, All Things Distributed)](https://www.allthingsdistributed.com/2007/10/amazons_dynamo.html) — "R + W > N yields a quorum-like system", the common (3,2,2) configuration, sloppy quorum and hinted handoff, vector clocks, virtual nodes.
- [Apache Cassandra, Dynamo architecture](https://apache.googlesource.com/cassandra/+/5fb6f95859f3b08e1037439ce1fe1475434af1dd/doc/source/architecture/dynamo.rst) — consistency levels ONE, TWO, THREE, QUORUM (n/2 + 1), ALL, LOCAL_QUORUM, EACH_QUORUM; "W + R > RF".
- [Lamport, Time, Clocks and the Ordering of Events in a Distributed System (Microsoft Research)](https://www.microsoft.com/en-us/research/publication/time-clocks-ordering-events-distributed-system) — partial order of events by causality, timestamps for a total order consistent with it, logical clocks.
- [Ongaro and Ousterhout, In Search of an Understandable Consensus Algorithm (Raft)](https://www.cs.bu.edu/~jappavoo/jappavoo.github.com/451/papers/raft-extended.pdf) — available while a majority is up, five servers tolerate two failures, commit on majority replication, randomized election timeouts.
