# CQRS manifest: fields, checks and findings

`cqrs.yaml` declares the command side, the query side, the read models and the operational
promises. `scripts/cqrs_check.py` proves the declaration is complete and that the write side does
not import the read side.

## A complete manifest

```yaml
schema_version: 1
root: shop
write_model:
  paths:
    - src/modules/ordering/domain
    - src/modules/ordering/application
read_models:
  - name: order_summary
    paths: [src/modules/ordering/read/order-summary.ts]
    source_events: [OrderPlaced, OrderCancelled]
    idempotency_key: event_id
    rebuild: src/modules/ordering/read/rebuild-order-summary.sql
    lag_metric: order_summary_lag_seconds
commands:
  - name: PlaceOrder
    handler: src/modules/ordering/application/place-order.ts
    writes: [orders, outbox]
    returns: id
queries:
  - name: GetOrderSummary
    handler: src/modules/ordering/read/get-order-summary.ts
    reads: [order_summary]
    writes: []
events:
  - OrderPlaced
  - OrderCancelled
```

## Fields

| Field | Required | Meaning |
|---|---|---|
| `schema_version` | Yes | Must be `1` |
| `root` | Yes | Source tree relative to the manifest |
| `write_model.paths` | Yes | Directories or files that hold the write model and command handlers |
| `read_models[].name` | Yes | Unique read-model name |
| `read_models[].paths` | Yes | Files or directories that implement the read model |
| `read_models[].source_events` | Yes | Events that feed the projection |
| `read_models[].idempotency_key` | Yes | Field used to dedupe a redelivered event |
| `read_models[].rebuild` | Yes | Script, SQL file or documented command that rebuilds it |
| `read_models[].lag_metric` | Yes | Metric that exposes projection delay |
| `commands[].handler` | Yes | File that handles the command |
| `commands[].writes` | Yes | Tables, aggregates or stores the command changes |
| `commands[].returns` | Yes | `id`, `void`, `result` or a small scalar description |
| `queries[].handler` | Yes | File that handles the query |
| `queries[].reads` | Yes | Read-model names or `write_model` |
| `queries[].writes` | Yes | Must be `[]` |
| `events[]` | Yes | Event names the read models may source |

## Checks

| Finding | Trigger | Fix |
|---|---|---|
| `query-writes` | A query declares a non-empty `writes` | Remove the write; a query must be read-only |
| `unknown-event` | A read model sources an event not in `events` | Add the event or correct the source |
| `unknown-read-model` | A query reads a name not declared in `read_models` or `write_model` | Add the read model or correct the name |
| `missing-path` | A write path, read path, handler or rebuild file does not exist | Create it or correct the manifest |
| `write-imports-read` | A write-model file imports a read-model path | Remove the dependency; the write model is the source of truth |
| `command-imports-read` | A command handler imports a read-model path | Return an id or a small result; do not read the projection |
| `overlapping-model` | A read-model path is inside a write-model path, or the reverse | Separate the two models |

## Example findings

```text
[FAIL] query-writes: GetOrderSummary declares writes but a query must be read-only
[FAIL] write-imports-read: src/modules/ordering/domain/order.ts imports src/modules/ordering/read/order-summary.ts
[FAIL] unknown-event: order_summary sources 'OrderRefunded', not declared in events
```

## What the checker cannot see

- Runtime writes performed by a query through a shared connection or ORM session.
- Dynamic imports, reflection and generated projection classes.
- Whether the idempotency key is actually unique and committed with the read-model write.
- Whether the rebuild produces the same answer as the live projection.
- Whether the lag budget matches the product's promise.

Those need tests, a code review and a production metric.
