# Protocols, budgets and contracts

## Choosing the interaction style

| Question | Synchronous call | Command on a queue | Published event |
|---|---|---|---|
| Does the caller need the result to answer? | Yes | No | No |
| How many receivers? | One | One | Any number |
| Must the receiver be up right now? | Yes | No | No |
| Who knows whom? | Caller knows callee | Sender knows the queue | Producer knows nobody |
| Failure surfaces as | Error or timeout to the caller | Retries, dead-letter queue | Retries per subscriber, dead-letter queue |

## REST/HTTP and gRPC

| Aspect | gRPC | HTTP APIs with JSON |
|---|---|---|
| Contract | Required `.proto` | Optional (OpenAPI) |
| Transport | HTTP/2 | HTTP |
| Payload | Protobuf (binary) | JSON (text) |
| Streaming | Client, server, bidirectional | Client, server |
| Browser clients | Need gRPC-Web or JSON transcoding | Native |
| Deadlines | Sent to the server with the call | Not part of HTTP; use client timeouts and propagate a budget header if you need one |

Use gRPC for internal, latency-sensitive, polyglot service-to-service calls where both sides
generate code from the same `.proto`. Use HTTP/JSON for browsers, partners and public APIs, and
where people need to read and craft requests. Both need timeouts, retries only for idempotent
operations, and a versioned contract.

## Turning a latency budget into timeouts

1. Start from the entry point's budget, for example 300 ms at the gateway.
2. Subtract the gateway's own work; the rest is the budget of its first stage.
3. Within a stage, every parallel call gets at most the stage's budget; sequential stages share
   what is left.
4. For each call, compare the timeout with the callee's computed critical path
   (`scripts/call_graph_budget.py` warns when it is lower). A timeout below the callee's path is
   only acceptable for optional calls with a fallback.
5. Propagate the remaining budget as a deadline so callees stop when the caller has given up.
6. Leave room for one retry only where `resilience-patterns` says a retry is safe and affordable.

## Contract rules

- Publish the contract (OpenAPI document, `.proto` file, message schema) from the service's
  repository and version it with the code.
- Within a version, make additive changes only: new optional fields, new endpoints or RPCs, new
  enum values only if clients tolerate unknown values.
- In Protobuf, never reuse or renumber a field number; reserve removed numbers and names.
- In JSON APIs, clients ignore unknown fields; servers never change a field's type or meaning.
- Breaking changes get a new version run side by side, with a deprecation period and usage
  monitoring before the old version is removed.
- Test the contract from the consumer side (consumer-driven contract tests) in the provider's CI.

## Call-graph file conventions

- One file per critical user journey, named after it (`checkout.yaml`).
- `latency_ms` is the service's own p99 work excluding downstream calls; measure it from traces
  (span duration minus child spans) rather than guessing.
- `availability` is the fraction of requests the service answers correctly on its own; use the
  measured success rate over the SLO window, not the platform SLA alone.
- Mark a call `optional: true` only if a tested fallback exists, and `async: true` only if the
  caller does not wait for it.
