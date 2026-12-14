---
name: event-driven-architecture
description: >-
  Designs event-driven systems: choosing events versus commands, publish-subscribe versus event
  streaming, notification versus state-carrying payloads, event envelopes (CloudEvents), naming,
  keys and ordering, consumer independence, and schema evolution with explicit compatibility
  modes, with a deterministic checker that classifies JSON Schema changes as BACKWARD, FORWARD,
  FULL or NONE compatible using Confluent Schema Registry's definitions. Use when the user designs
  domain or integration events, asks whether a schema change is breaking, mentions Kafka, Event
  Hubs, Event Grid, Schema Registry, Avro or JSON Schema compatibility, "backward compatible",
  event versioning, event sourcing versus event notification, or pub/sub topics.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "event-driven, events, pub/sub, event streaming, kafka, schema registry, schema evolution, compatibility, json schema, cloudevents"
---

# Event-Driven Architecture

In an event-driven system, producers announce facts ("OrderPlaced") and do not know who reacts.
That decoupling is the point, and it is also the risk: producers and consumers deploy
independently, so every event is a public contract that outlives the code that wrote it. Good
event design names facts in the past tense, carries a stable id and key, says which schema it
follows, and changes that schema only in ways the agreed compatibility mode allows, checked by a
tool on every change rather than discovered by a consumer in production.

## When to use

- Designing domain or integration events, topics and their payloads.
- Choosing between publish-subscribe and an event stream (log) for a use case.
- Changing an event schema, or setting the compatibility mode of a topic or subject.
- Deciding what an event carries: only keys, or the state consumers need.
- Reviewing consumers that break when a producer deploys.

## When not to use

- Making delivery reliable (outbox, inbox, dead-letter queues, sagas): use `reliable-messaging`.
- Connecting enterprise systems with routing and transformation: use
  `enterprise-integration-patterns`.
- Versioning synchronous HTTP or gRPC APIs: use `api-evolution` or `api-design`.
- Choosing between synchronous and asynchronous calls for a request path: use
  `service-communication`.
- Azure Event Hubs, Event Grid or Service Bus configuration: use `azure-messaging-integration`.

## Core principles

1. **Events are facts; commands are requests.** An event (`OrderPlaced`) states something that
   happened and has any number of consumers; a command (`ReserveStock`) asks one receiver to act
   and can be refused. Do not disguise commands as events.
2. **Every event has an envelope.** A unique id (source + id identifies it, so consumers can drop
   duplicates), a type, a source, a time, a subject or key, and a reference to its schema.
   CloudEvents 1.0 standardises these attributes.
3. **Choose the payload deliberately.** Keys only (consumers call back for details) keeps events
   small but couples consumers to the producer's API; state in the payload lets consumers act
   alone but makes the payload a contract.
4. **Key for order.** Logs order events within a partition only. Use the entity id as the key so
   all events of one entity stay in order; never assume order across keys.
5. **The schema is a contract with a compatibility mode.** BACKWARD: new consumers read old
   events (upgrade consumers first). FORWARD: old consumers read new events (upgrade producers
   first). FULL: both, any order. Choose per topic, enforce it in CI and in the registry.
6. **Know your content model.** In JSON Schema, a closed model (`additionalProperties: false`)
   and an open model react oppositely to added and removed fields. Pick one per event family.
7. **Never repurpose a field.** Changing a field's meaning or type is a new field (or a new event
   type); renames are an add plus a later remove, each checked separately.
8. **Consumers are tolerant readers.** Read only the fields you need, ignore unknown ones where
   the schema allows them, default missing optional fields, and dead-letter events that can never
   be processed.

## Workflow

1. **Name the facts.** Past-tense event types per aggregate or bounded context; one event per
   business fact, not per database change.
2. **Pick the channel model.** Publish-subscribe for fan-out to current subscribers; an event
   stream (log) when consumers need replay, independent positions or ordering per key.
3. **Define the envelope and key.** CloudEvents attributes, the partition key (usually the entity
   id), and a `dataschema` reference with a version.
4. **Write the schema** with an explicit content model and the compatibility mode for the subject
   (Schema Registry's default is BACKWARD).
5. **Check every change.** `python3 scripts/schema_compat.py old.json new.json --mode BACKWARD`
   (add more versions with `--mode BACKWARD_TRANSITIVE` to check against all of them). A FAIL
   means: change the design, add a new event type, or run a coordinated migration.
6. **Plan the rollout order** from the mode: consumers first for BACKWARD, producers first for
   FORWARD, any order for FULL.
7. **Make consumers safe:** deduplicate by source + id, tolerate unknown fields, and route
   unprocessable events to a dead-letter destination (`reliable-messaging`).
8. **Observe:** a correlation id in every event, consumer lag per partition, dead-letter counts.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| New subscribers must see past events, or consumers replay | Event stream (log) with retention | Pub/sub does not keep events for new subscribers |
| Events only trigger work in current subscribers | Publish-subscribe topic | Simpler; no offsets to manage |
| Consumers need the data to act without calling back | State in the payload | Avoids a synchronous dependency on the producer |
| The data is large, sensitive or changes shape often | Keys only, consumers fetch details | Smaller contract, but consumers depend on the producer's API |
| Consumers upgrade before producers | BACKWARD (or BACKWARD_TRANSITIVE) | New readers can read old events |
| Producers upgrade before consumers | FORWARD (or FORWARD_TRANSITIVE) | Old readers can read new events |
| Teams deploy independently in any order | FULL (or FULL_TRANSITIVE) | Both directions hold |
| A change is NONE compatible | A new event type or a new topic, run side by side | Consumers migrate at their own pace |

## Examples

### Checking a schema change

```text
$ python3 scripts/schema_compat.py assets/examples/order-placed.v1.json assets/examples/order-placed.v2.json
PASS: order-placed.v2.json is BACKWARD compatible with order-placed.v1.json (required BACKWARD, policy STRICT)
order-placed.v1.json -> order-placed.v2.json: BACKWARD (2 change(s))
  BW yes FW no   #/properties/coupon_code: optional property 'coupon_code' added (closed model)
  BW yes FW no   #/properties/currency/enum: enum values: 1 added, 0 removed
```

```text
$ python3 scripts/schema_compat.py assets/examples/order-placed.v2.json assets/examples/order-placed.v3-breaking.json
FAIL: order-placed.v3-breaking.json is NONE compatible with order-placed.v2.json (required BACKWARD, policy STRICT)
order-placed.v2.json -> order-placed.v3-breaking.json: NONE (4 change(s))
  BW no  FW no   #/properties/buyer_id: required property 'buyer_id' added (closed model)
  BW no  FW no   #/properties/customer_id: required property 'customer_id' removed (closed model)
  BW yes FW no   #/properties/total/minimum: minimum 0 removed
  BW no  FW no   #/properties/total/type: type changed: number -> string
```

The same optional field added to an open model (`customer-updated.v1.json` → `v2`) is FORWARD
only under the default strict policy, because old data may already carry an undeclared field of
that name with any value; `--policy lenient` reports it as FULL.

### Event envelope (Python, CloudEvents 1.0)

```python
def order_placed(order: dict) -> dict:
    return {
        "specversion": "1.0",
        "id": str(uuid.uuid4()),                 # source + id is unique per event
        "source": "/orders",
        "type": "com.example.orders.OrderPlaced",
        "subject": order["order_id"],            # the entity; also the partition key
        "time": datetime.now(timezone.utc).isoformat(),
        "datacontenttype": "application/json",
        "dataschema": "https://schemas.example.com/orders/order-placed/v2.json",
        "data": order,
    }
```

### Tolerant reader (TypeScript)

```typescript
type OrderPlaced = { orderId: string; total: number; currency: string; couponCode: string | null };

export function readOrderPlaced(data: Record<string, unknown>): OrderPlaced {
  const orderId = data["order_id"];
  const total = data["total"];
  const currency = data["currency"];
  if (typeof orderId !== "string" || typeof total !== "number" || typeof currency !== "string") {
    throw new Error("OrderPlaced is missing a required field"); // permanent: dead-letter it
  }
  const coupon = data["coupon_code"];
  return { orderId, total, currency, couponCode: typeof coupon === "string" ? coupon : null };
}
```

It reads a v1 event without `coupon_code` and a v2 event with it (and with a field it does not
know) without change.

## Patterns and anti-patterns

```text
✅ Do: OrderPlaced, PaymentCaptured: past-tense facts owned by one producer.
❌ Don't: OrderTableRowUpdated, or "events" that tell one consumer what to do.

✅ Do: key events by entity id; rely on order only within that key.
❌ Don't: assume global order across partitions, consumers or topics.

✅ Do: add a new optional field, check it with schema_compat.py, roll out in the mode's order.
❌ Don't: rename or retype a field in place and tell consumers in a chat message.

✅ Do: a new event type (OrderPlacedV2 or a new topic) for a NONE-compatible change.
❌ Don't: set the subject's compatibility to NONE to get the deployment through.

✅ Do: consumers deduplicate by source + id and dead-letter events they can never process.
❌ Don't: block a partition retrying an event that will never parse.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `schema-compat` | `python3 scripts/schema_compat.py OLD.json NEW.json [MORE.json] [--mode MODE] [--policy strict\|lenient] [--json]` | For the JSON Schema keywords it analyses (type, enum/const, properties, required, additionalProperties, items, anyOf/oneOf, numeric and length bounds, pattern, format, multipleOf, uniqueItems), whether every old instance is valid under the new schema (BW) and every new instance under the old (FW), against the required mode, transitively if asked | Changes in meaning; `$ref` targets (not resolved: references and `$defs` are compared as text and any change counts as NONE); `allOf`, `not`, conditionals, `patternProperties` and tuple `items` (any change counts as NONE); overlap between `oneOf` variants; Avro or Protobuf rules; the registry's own verdict |

Exit codes: 0 the result meets `--mode`, 1 it is weaker, 2 invalid input. Run it in CI on every
schema file change, and keep the registry's compatibility setting on as the second gate.

## Checklist

- [ ] Every event type is a past-tense fact with one owning producer.
- [ ] Every event carries id, source, type, time, a key (subject) and a schema reference.
- [ ] Each subject has a declared compatibility mode and content model.
- [ ] `schema_compat.py` passes for every schema change in CI, transitively where required.
- [ ] Rollout order follows the mode (consumers first for BACKWARD, producers first for FORWARD).
- [ ] Consumers deduplicate by source + id, ignore unknown fields and dead-letter poison events.
- [ ] Ordering assumptions are limited to one key within one partition.

## Sharp edges

- **Open versus closed model** — symptom: an "obviously safe" added field fails the registry.
  Cause: in an open model old data may already carry that field with any value, so the change is
  only FORWARD under the strict policy. Fix: pick the content model per event family, and know
  the subject's compatibility policy.
- **Required means required forever** — symptom: a field cannot be removed. Cause: removing a
  required field breaks old consumers (not FORWARD). Fix: add fields as optional; make required
  only what is required for the life of the event type.
- **Enum growth** — symptom: old consumers crash on a new value. Cause: adding an enum value is
  BACKWARD only. Fix: consumers handle unknown values, or upgrade consumers first.
- **Transitive versus last version** — symptom: replaying old events breaks a consumer that
  passed the check. Cause: BACKWARD checks only the previous version. Fix: use
  BACKWARD_TRANSITIVE for topics that are replayed from the beginning.
- **`$ref` hides changes** — symptom: the checker reports "not analysed" for `$defs`. Cause: the
  tool does not resolve references. Fix: inline the changed definition for the check, or review
  it by hand.

## Related skills

- `reliable-messaging` — outbox, inbox, dead-letter queues and sagas.
- `enterprise-integration-patterns` — routing, transformation and integration styles.
- `service-communication` — when to call synchronously and when to publish.
- `consistency-models` — eventual consistency and conflict-resolution rules.
- `api-evolution` — versioning synchronous APIs.
- `azure-messaging-integration` — Event Hubs, Event Grid and Service Bus.

## Reference files

| File | Read it when |
|---|---|
| [references/compatibility-rules.md](references/compatibility-rules.md) | You need the full mapping of JSON Schema changes to BW/FW and the rollout order per mode |
| [assets/examples/order-placed.v2.json](assets/examples/order-placed.v2.json) | You want a closed-model event schema to start from |

## Sources

- [Confluent, Schema Evolution and Compatibility for Schema Registry](https://docs.confluent.io/platform/current/schema-registry/fundamentals/avro.html) — BACKWARD, FORWARD, FULL, NONE and transitive modes, which side upgrades first, BACKWARD as the default.
- [Confluent Cloud, Schema Evolution and Compatibility (JSON Schema tables)](https://docs.confluent.io/cloud/current/sr/fundamentals/schema-evolution.md) — JSON Schema rules for open and closed content models under the strict and lenient policies; STRICT as the default policy.
- [CloudEvents specification](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) — required attributes id, source, specversion, type; source + id unique; consumers may treat identical source and id as duplicates.
- [Microsoft, Event-driven architecture style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/event-driven) — publish-subscribe versus event streaming, ordering within a partition, payload with all attributes versus keys only, schema evolution and ordering challenges.
