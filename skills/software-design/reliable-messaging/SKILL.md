---
name: reliable-messaging
description: >-
  Designs and reviews asynchronous messaging that neither loses nor double-applies work:
  at-least-once delivery with idempotent consumers, the transactional outbox, the inbox (dedupe
  marker in the same transaction as the effect), dead-letter queues and poison messages, ordering,
  and sagas built from compensable, pivot and retryable steps, with a deterministic checker for
  saga step order and outbox/inbox declarations. Use when the user designs a saga or distributed
  transaction, asks about compensation, "dual write", outbox or inbox, duplicate or lost messages,
  exactly-once, idempotent consumers, dead-letter queues, poison messages or message retries.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "messaging, saga, compensation, outbox, inbox, idempotent consumer, at-least-once, dead-letter queue, poison message, distributed transactions"
---

# Reliable Messaging

Brokers deliver at least once, processes crash between two writes, and a distributed business
transaction cannot hold a lock across services. Reliable messaging accepts all three: every
state change and the message that announces it commit together (outbox), every consumer applies
a message once no matter how often it arrives (inbox), messages that can never succeed are parked
with their reason (dead-letter queue), and a multi-service operation is a saga whose steps are
either undoable, the single point of no return, or safe to repeat until they succeed.

## When to use

- A business operation spans several services or databases (order, payment, shipping).
- A service saves data and publishes an event or sends a command about it.
- A consumer must not apply a message twice (payments, stock, notifications).
- Designing retries, dead-letter handling and alerting for queues and topics.
- Reviewing a saga, a choreography of events or an orchestrator's workflow.

## When not to use

- Routing, transformation and integration between enterprise systems: use
  `enterprise-integration-patterns`.
- Event design, schemas and event versioning: use `event-driven-architecture`.
- Synchronous retries and timeouts between services: use `resilience-patterns`.
- Azure Service Bus or Event Hubs configuration specifics: use `azure-messaging-integration`.
- Background job scheduling (cron, delayed jobs): use `background-jobs-scheduling`.

## Core principles

1. **Delivery is at-least-once; processing must be idempotent.** Brokers redeliver after
   timeouts, crashes and lock expiry. "Exactly once" is at-least-once delivery plus a consumer that
   recognises repeats by a stable message or business key.
2. **Never dual-write.** "Save, then publish" loses the message if the process dies in between;
   "publish, then save" announces something that never happened. Write the outgoing message to an
   outbox table in the same transaction as the state change and let a relay publish it.
3. **Deduplicate in the same transaction as the effect.** The inbox marker (processed message id)
   and the business change commit together. Keep markers longer than the broker can redeliver,
   including replays from the dead-letter queue.
4. **Use a stable identifier.** Deduplicate on an id the producer assigns once per logical
   message or on a business idempotency key, never on a transport id that changes per delivery.
5. **Bound redelivery and park poison messages.** Permanent failures (invalid payload, failed
   validation) go to the dead-letter queue at once; transient failures retry with backoff up to a
   delivery limit. Every dead-lettered message carries its reason and raises an alert.
6. **Order a saga: compensable, then pivot, then retryable.** Steps before the point of no return
   must be undoable; the pivot is the single step after which the saga only moves forward; steps
   after it must be idempotent and retried until they succeed.
7. **Compensations are business operations, not rollbacks.** They undo the effect of completed
   work (refund, release, cancel), may run in a different order, can fail, and must themselves be
   idempotent and retried.
8. **Make in-flight state visible.** A saga is not isolated: other sagas see its intermediate
   state. Use semantic locks (a PENDING status), commutative updates or rereading values before
   updates to prevent lost updates and dirty reads.

## Workflow

1. **List the steps** of the business operation in order, with the service that owns each.
2. **Classify each step.** Can it be undone by a business action (compensable)? Is it the point
   after which you must finish (pivot: charging a card, issuing a ticket, sending to a carrier)?
   Is it safe to repeat until it succeeds (retryable)? Move irreversible side effects such as
   customer e-mails after the pivot.
3. **Write the saga file** in the format of `assets/examples/saga-place-order.yaml`, including a
   `messaging` entry for every service that publishes or consumes.
4. **Run the checker.** `python3 scripts/saga_check.py saga.yaml`. Fix every FAIL; each WARN
   needs a fix or a written reason.
5. **Implement the outbox** per publisher: outbox row in the state-change transaction, a relay
   (polling or change feed) that publishes unsent rows and marks them, and a stable message id.
6. **Implement the inbox** per consumer: dedupe marker plus effect in one transaction, retention
   longer than the redelivery and replay window.
7. **Configure dead-lettering:** delivery limit, permanent-error classification, alert, and a
   documented replay procedure that goes through the same inbox.
8. **Decide orchestration or choreography.** An orchestrator makes the order explicit and
   testable; choreography avoids a central component but spreads the flow across services.
9. **Verify:** rerun the checker in CI; test crash points (after commit before publish, after
   effect before ack) and duplicate delivery with integration tests.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| A service changes state and must tell others | Transactional outbox plus relay | One local transaction; the relay retries publishing |
| A consumer's effect must not repeat | Inbox: dedupe marker in the effect's transaction | Redelivery is normal under at-least-once |
| The effect is naturally idempotent (set status, upsert by key) | Rely on it, still keyed by a stable id | Simpler than an inbox, same guarantee |
| A message can never succeed (bad schema, invalid data) | Dead-letter at once with the reason | Retrying a poison message wastes capacity and blocks ordered queues |
| A failure is transient (timeout, throttling) | Retry with backoff up to a delivery limit, then dead-letter | Most transient faults clear; the limit stops endless loops |
| The workflow has many steps or branches | Orchestrated saga | One place shows the order and the state |
| Few services, simple linear flow | Choreography with events | No central coordinator to run |
| A step cannot be undone | Make it the pivot, or move it after the pivot | Only one point of no return is possible |

## Examples

### Outbox and inbox (Python, SQLite)

```python
def place_order(order_id: str) -> None:
    """State change and outgoing message commit together, or not at all."""
    db.execute("BEGIN")
    try:
        db.execute("INSERT INTO orders VALUES (?, 'PENDING')", (order_id,))
        db.execute("INSERT INTO outbox (id, type, payload) VALUES (?, ?, ?)",
                   (str(uuid.uuid4()), "OrderCreated", json.dumps({"order_id": order_id})))
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise

def relay(publish) -> int:
    """Publish unsent rows, then mark them. A crash between the two re-publishes: at-least-once."""
    rows = db.execute("SELECT id, type, payload FROM outbox WHERE sent_at IS NULL ORDER BY rowid").fetchall()
    for message_id, kind, payload in rows:
        publish({"message_id": message_id, "type": kind, **json.loads(payload)})
        db.execute("UPDATE outbox SET sent_at = 'now' WHERE id = ?", (message_id,))
    return len(rows)

def handle(message: dict) -> str:
    """Inbox: the dedupe marker and the effect commit in one transaction."""
    db.execute("BEGIN")
    try:
        db.execute("INSERT INTO inbox VALUES (?)", (message["message_id"],))
    except sqlite3.IntegrityError:
        db.execute("ROLLBACK")
        return "duplicate ignored"
    db.execute("INSERT INTO picking VALUES (?)", (message["order_id"],))
    db.execute("COMMIT")
    return "applied"
```

Delivering the same message twice prints `['applied', 'duplicate ignored']` and leaves one row in
`picking`. The message id is created once, in the outbox row, so every redelivery carries it.

### Poison messages (TypeScript)

```typescript
type Message = { id: string; body: string; deliveryCount: number };
class PermanentError extends Error {}
const MAX_DELIVERIES = 5;

export function settle(msg: Message, handler: (m: Message) => void): "ack" | "retry" | "dead-letter" {
  try {
    handler(msg);
    return "ack";
  } catch (err) {
    if (err instanceof PermanentError) return "dead-letter"; // will never succeed
    return msg.deliveryCount >= MAX_DELIVERIES ? "dead-letter" : "retry";
  }
}
```

### Checking a saga

```text
$ python3 scripts/saga_check.py assets/examples/saga-wrong-order.yaml
FAIL: book-trip: 5 fail, 1 warn
5 steps, pivot: issue-ticket, messaging not declared
   1. retryable   send-confirmation-email @notifications
   2. compensable hold-hotel @hotels
   3. pivot       issue-ticket @flights
   4. compensable reserve-car @cars (compensation: cancel-car)
   5. retryable   charge-card @payments
[FAIL] compensation-not-idempotent: reserve-car: compensation 'cancel-car' is not idempotent; a failed compensation is retried
[FAIL] missing-compensation: hold-hotel: compensable step names no compensation
[FAIL] order: reserve-car: compensable step runs after the pivot 'issue-ticket'; ...
[FAIL] order: send-confirmation-email: retryable step runs before the pivot 'issue-ticket'; ...
[FAIL] retryable-not-idempotent: charge-card: retryable step is not declared idempotent: true; ...
[WARN] compensation-idempotency-undeclared: hold-hotel: declare compensation_idempotent; ...
```

`assets/examples/saga-dual-write.yaml` passes the step rules but fails `dual-write` and
`no-dedupe`; `assets/examples/saga-place-order.yaml` is the fixed shape.

## Patterns and anti-patterns

```text
✅ Do: insert the outgoing message into an outbox table inside the business transaction.
❌ Don't: commit, then publish; or dispatch "after commit" and call it an outbox (a crash after
   the commit still loses the message).

✅ Do: insert the processed message id and apply the effect in one transaction.
❌ Don't: check "already processed?" in a cache, apply the effect, then record the id separately.

✅ Do: deduplicate on a producer-assigned message id or a business idempotency key.
❌ Don't: deduplicate on the broker's delivery id or lock token, which change per delivery.

✅ Do: compensable steps, then one pivot, then retryable idempotent steps.
❌ Don't: send the customer e-mail first; it cannot be taken back when payment fails.

✅ Do: dead-letter with the reason and alert; replay through the same inbox.
❌ Don't: retry forever, or delete poison messages silently.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `saga-check` | `python3 scripts/saga_check.py SAGA.yaml [--json]` | One pivot at most; compensable steps before it and retryable steps after it; every compensable step has a compensation; retryable steps and compensations are declared idempotent; every publisher declares a same-transaction outbox; every consumer declares a dedupe key committed with the effect and a dead-letter limit | That the code does what the file declares; that compensations really undo the effect; isolation between concurrent sagas; broker configuration. Prove those with integration tests that crash between steps and redeliver messages |

Exit codes: 0 no FAIL finding, 1 at least one FAIL, 2 invalid input. Keep the saga file next to
the orchestrator or the services and run the checker in CI.

## Checklist

- [ ] Every step is classified compensable, pivot or retryable, and `saga_check.py` passes.
- [ ] Irreversible side effects (customer messages, external submissions) run after the pivot.
- [ ] Every compensation is an idempotent business operation with its own retries and alert.
- [ ] Every publisher writes to an outbox in the same transaction as its state change.
- [ ] Every consumer commits a dedupe marker with its effect, keyed by a stable id.
- [ ] Dedupe markers outlive the redelivery window and dead-letter replays.
- [ ] Every queue or subscription has a delivery limit, a dead-letter destination, an alert and a replay procedure.
- [ ] Concurrent sagas are protected by semantic locks, commutative updates or reread checks.

## Sharp edges

- **Relay publishes twice** — symptom: duplicates although there is an outbox. Cause: the relay
  crashed after publishing and before marking the row. Fix: expected; consumers deduplicate.
- **Ordering lost after retries** — symptom: `OrderUpdated` handled before `OrderCreated`. Cause:
  parallel consumers or redelivery after a later message. Fix: partition or session by entity id,
  and make handlers tolerate or detect out-of-order versions.
- **Dedupe markers purged too early** — symptom: duplicates after a dead-letter replay. Cause:
  retention shorter than the replay window. Fix: retain beyond the longest redelivery and replay.
- **Compensation that fails** — symptom: saga stuck half undone. Cause: compensation assumed to
  always succeed. Fix: record progress, retry the compensation, dead-letter and alert when retries
  run out.
- **Poison message blocks an ordered queue** — symptom: one partition or session stops. Cause:
  the head message fails forever. Fix: delivery limit plus dead-letter, and an alert on age.

## Related skills

- `enterprise-integration-patterns` — channels, routing, CDC and integration between systems.
- `event-driven-architecture` — event design, schemas and compatibility.
- `distributed-systems-fundamentals` — delivery semantics, idempotency and ordering in depth.
- `consistency-models` — eventual consistency, conflict resolution and staleness budgets.
- `resilience-patterns` — retries, timeouts and idempotency on synchronous calls.
- `azure-messaging-integration` — Service Bus and Event Hubs specifics.

## Reference files

| File | Read it when |
|---|---|
| [references/saga-design.md](references/saga-design.md) | You classify steps, pick orchestration or choreography, or handle saga isolation anomalies |
| [assets/examples/saga-place-order.yaml](assets/examples/saga-place-order.yaml) | You write a saga file for the checker |

## Sources

- [Microsoft, Saga distributed transactions pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/saga) — compensable, pivot ("point of no return") and retryable transactions; choreography and orchestration; lost updates, dirty and fuzzy reads; semantic lock, commutative updates, pessimistic view, reread values.
- [Microsoft, Compensating Transaction pattern](https://learn.microsoft.com/azure/architecture/patterns/compensating-transaction) — compensation steps as idempotent commands, compensations can fail and must resume, need not run in reverse order.
- [Microsoft, Idempotent Consumer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/idempotent-consumer) — at-least-once delivery by most brokers, dedupe marker in the same transaction as the side effects, stable identifiers, retention beyond the redelivery window and dead-letter resubmissions.
- [Microsoft, Transactional Outbox pattern with Azure Cosmos DB](https://learn.microsoft.com/azure/architecture/databases/guide/transactional-outbox-cosmos) — lost events from dual writes, saving the business object and its events in one transaction, at-least-once relay so consumers stay idempotent.
