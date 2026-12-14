# Reliable messaging: outbox, CDC, idempotency, ordering, dead letters

## The dual-write problem

```text
BEGIN; INSERT order; COMMIT;        -- succeeds
broker.publish(OrderPlaced)         -- network error, broker outage or process crash
```

The order exists and nobody is told. Reversing the order (publish, then commit) announces orders
that do not exist. Two separate writes cannot be made atomic without a shared transaction, and
distributed transactions are rarely available or desirable. Two patterns fix this.

## Transactional outbox

Write the business change and the outgoing message to the **same database in one transaction**.
A separate relay reads unsent messages and publishes them.

```sql
-- PostgreSQL example
CREATE TABLE outbox (
    id             uuid PRIMARY KEY,            -- becomes the message ID (stable across retries)
    aggregate_type text        NOT NULL,        -- e.g. 'Order' (routing / topic)
    aggregate_id   text        NOT NULL,        -- ordering key (partition / session)
    event_type     text        NOT NULL,        -- e.g. 'OrderPlaced.v1'
    payload        jsonb       NOT NULL,
    occurred_at    timestamptz NOT NULL DEFAULT now(),
    published_at   timestamptz NULL
);
CREATE INDEX outbox_unpublished ON outbox (occurred_at) WHERE published_at IS NULL;
```

```python
# Write side: one transaction for the order and its event (psycopg 3)
import json, uuid
import psycopg

def place_order(conn: psycopg.Connection, order: dict) -> None:
    with conn.transaction():
        conn.execute(
            "INSERT INTO orders (id, customer_id, total) VALUES (%s, %s, %s)",
            (order["id"], order["customer_id"], order["total"]),
        )
        conn.execute(
            "INSERT INTO outbox (id, aggregate_type, aggregate_id, event_type, payload) "
            "VALUES (%s, 'Order', %s, 'OrderPlaced.v1', %s)",
            (uuid.uuid4(), order["id"], json.dumps(order)),
        )
```

```python
# Relay: polls unpublished rows, publishes, marks them. Safe to run as several instances.
def relay_batch(conn: psycopg.Connection, publish, batch_size: int = 100) -> int:
    with conn.transaction():
        rows = conn.execute(
            "SELECT id, aggregate_type, aggregate_id, event_type, payload FROM outbox "
            "WHERE published_at IS NULL ORDER BY occurred_at "
            "LIMIT %s FOR UPDATE SKIP LOCKED",
            (batch_size,),
        ).fetchall()
        for msg_id, agg_type, agg_id, event_type, payload in rows:
            # message_id = outbox id, ordering key = aggregate id
            publish(topic=agg_type, key=agg_id, message_id=str(msg_id),
                    event_type=event_type, body=payload)
            conn.execute("UPDATE outbox SET published_at = now() WHERE id = %s", (msg_id,))
    return len(rows)
```

Properties and rules:

- Delivery is **at-least-once**: if the relay crashes after publishing but before the update
  commits, the message is published again with the same ID. Consumers must be idempotent.
- `FOR UPDATE SKIP LOCKED` lets several relay instances share the work, but rows for the same
  aggregate can then be published out of order across instances. If per-aggregate order matters,
  run one relay per partition of aggregate IDs, or a single relay.
- Clean up published rows on a schedule. Never delete *unpublished* rows on a timer: an outage
  longer than the retention silently loses events.
- Alert when the oldest unpublished row is older than your freshness target.

### Outbox on Azure Cosmos DB

The Azure Architecture Center sample stores the business document and its event documents in
the same container and logical partition and writes them with a transactional batch (ACID within
one logical partition). A change feed processor reads new event documents and publishes them to
a Service Bus topic:

```csharp
var pk = new PartitionKey(DataObjects[0].PartitionKey);
var tb = Container.CreateTransactionalBatch(pk);
// CreateItem / ReplaceItem for the business object and its domain events
var tbResult = await tb.ExecuteAsync(cancellationToken);
```

Points the article makes:

- The change feed and its leases container track progress, so no "processed" flag is needed.
- Order is guaranteed within a logical partition; setting the Service Bus `SessionId` to the
  partition key preserves that order for consumers.
- On failure the processor resumes from the last checkpoint, so delivery is at-least-once;
  setting `MessageId` to the document ID lets Service Bus duplicate detection drop resends
  inside its detection window, but consumers must still be idempotent.
- Event documents are removed by TTL. If an event expires before it is published, it is lost:
  set TTL to cover the longest expected outage plus backlog processing (the article suggests
  multiple days, for example 10), and alert when the change feed backlog stops decreasing.
- The sample is not production-ready; libraries such as NServiceBus or MassTransit provide
  outbox implementations.

## Change data capture (CDC)

CDC reads the database's transaction log and emits a change event per row change. Use it when:

- you cannot change the source application (legacy, packaged software);
- you want an outbox without writing a relay (CDC on the outbox table);
- you are migrating data or keeping a read replica in another store.

Two ways to use it:

1. **CDC on business tables** — quick, but the events expose the source schema (`orders` row
   changed, column names and all). Put a translator in front of consumers and treat the stream as
   an internal, unstable contract.
2. **CDC on an outbox table** — the application writes intentional domain events to the outbox;
   CDC relays them. Debezium's Outbox Event Router, for example, takes the outbox row's `payload`
   as the message, uses `aggregateid` as the message key (keeping one aggregate's events ordered
   within a partition), routes by `aggregatetype`, and passes the row `id` as a header that
   consumers can use to drop duplicates.

Prefer option 2 for anything other teams consume.

## Idempotent receiver (inbox)

At-least-once delivery means duplicates from producer retries, lost acknowledgements, expired
locks and consumer crashes after side effects. The consumer must make duplicates harmless.

### First choice: natural idempotency

- Upsert keyed by business ID instead of insert.
- Set absolute values (`status = 'Shipped'`, `balance = 120`) instead of increments.
- `PUT` instead of `POST` for downstream calls; pass an idempotency key to APIs that support one.
- Event-carried state transfer with a version: apply only if `incoming.version > stored.version`.

### Otherwise: atomic dedup record

```sql
CREATE TABLE inbox (
    consumer     text NOT NULL,   -- several consumers may share the store
    message_id   text NOT NULL,   -- producer-assigned, stable across redeliveries
    processed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer, message_id)
);
```

```python
def handle(conn, consumer: str, message_id: str, apply_side_effects) -> None:
    with conn.transaction():
        cur = conn.execute(
            "INSERT INTO inbox (consumer, message_id) VALUES (%s, %s) "
            "ON CONFLICT DO NOTHING",
            (consumer, message_id),
        )
        if cur.rowcount == 0:
            return                      # duplicate: already processed; acknowledge and skip
        apply_side_effects(conn)        # same transaction as the inbox insert
    # acknowledge (complete) the message only after the transaction commits
```

Rules from the Azure Architecture Center Idempotent Consumer pattern:

- Key on a producer-assigned ID or business idempotency key; never on broker-generated
  delivery IDs, delivery counts or receive timestamps. For CloudEvents, `source` + `id` is
  unique per event.
- Enforce uniqueness in the store (unique constraint or conditional insert). A separate "check"
  then "set" is not safe with competing consumers.
- For side effects outside the transaction (third-party APIs), record *in-progress*, call, then
  record *completed* with the outcome; reconcile stale in-progress records.
- Keep dedup records at least as long as a message can be redelivered, including late
  resubmission from the dead-letter queue.
- Broker duplicate detection (for example Service Bus) works on the send side within a time
  window; it reduces producer-retry duplicates but does not replace an idempotent consumer.
- Log the dedup key and correlation ID; track a duplicates-detected metric.
- Pass the idempotency key downstream so each tier can deduplicate.

## Ordering

- Order exists only within a partition (Event Hubs, Kafka), a session (Service Bus sessions) or
  a logical partition (Cosmos DB change feed). Choose the key that matches the business need,
  usually the aggregate ID.
- Competing consumers on one queue break order. Use sessions or partitions so one consumer
  handles one key at a time (the Sequential Convoy pattern).
- Carry a version or sequence number; discard updates older than the stored version.
- Deduplication does not imply ordering, and ordering does not imply deduplication.

## Retries, poison messages and dead letters

| Error kind | Example | Handling |
|------------|---------|----------|
| Transient | Timeout, throttling (429), broker failover | Retry with exponential backoff and jitter, capped; then abandon for redelivery |
| Permanent, message-specific | Schema violation, unknown customer, failed business rule | Do not retry; dead-letter immediately with a reason |
| Permanent, system-wide | Bad deployment, expired credential | Stop consuming (circuit breaker), alert, fix, resume |

- Every queue and subscription has a dead-letter channel. Service Bus moves messages there after
  the maximum delivery count or when the TTL expires; Event Grid can dead-letter to Blob Storage
  when enabled.
- Write the failure reason and the exception into the dead-letter properties.
- Alert on DLQ depth and age, not only on presence.
- Provide a tested replay tool: inspect, fix data or code, resubmit with the **same message ID**
  so idempotency still works.
