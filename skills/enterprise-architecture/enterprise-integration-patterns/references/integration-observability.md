# Observability and operations for integrations

Integrations fail between systems, where nobody looks by default. Make every hop visible.

## Identifiers every message carries

| Identifier | Set by | Purpose |
|------------|--------|---------|
| Message ID | Producer (stable across retries) | Deduplication, DLQ resubmission, support queries |
| Correlation ID | First system in the business flow | Ties together every message and log line of one business transaction |
| Causation ID | Each producer: the ID of the message that caused this one | Reconstructs the chain of cause and effect |
| Trace context (`traceparent`) | Tracing library | Distributed traces across synchronous and asynchronous hops |
| Schema/type version | Producer | Diagnosing contract mismatches |

Copy the trace context into message headers when publishing, and restore it when consuming, so a
single trace shows API call -> outbox -> broker -> consumer -> downstream API. Most OpenTelemetry
messaging instrumentations do this; verify it for your broker client.

## Metrics per channel and consumer

| Metric | Why it matters | Typical alert |
|--------|----------------|---------------|
| Incoming/outgoing message rate | Detects stopped producers or consumers | Rate drops to zero during business hours |
| Active message count / consumer lag | Backlog building up | Lag above N minutes of normal throughput |
| Age of oldest message | Freshness promise to the business | Older than the agreed freshness target |
| Dead-letter count and age | Poison messages and silent failures | Any new DLQ message for critical flows; growth for others |
| Processing duration and failure rate | Consumer health | Error rate above baseline |
| Duplicates detected | Producer misconfiguration, short lock durations | Sudden increase |
| Outbox backlog (oldest unpublished row) | Relay or broker problems | Older than freshness target |
| Saga counts by state and age | Stuck business processes | Sagas in a non-final state beyond SLA |

## Logs

- Structured logs with message ID, correlation ID, message type, channel, consumer and outcome
  (processed, duplicate, retried, dead-lettered).
- Never log full payloads that contain personal data; log identifiers and a hash if needed
  (apply the Content Filter pattern to logs).
- Log the reason when dead-lettering.

## System management patterns in practice

- **Wire Tap** — subscribe an audit or analytics consumer to the topic instead of adding logging
  to every producer.
- **Message Store** — keep a time-bounded copy of messages to support replay and investigations;
  apply retention and access controls as for any data store.
- **Test Message** — inject synthetic messages (flagged so consumers skip side effects) to check
  a path end to end in production.
- **Control Bus** — pause/resume consumers, change log levels or switch routing without
  redeploying.
- **Detour** — route through extra validation temporarily during an incident.

## Runbooks to write before go-live

1. **Dead-letter queue growing** — identify message types and reasons; decide fix-forward or
   discard; resubmit with the original message ID; confirm idempotency handles repeats.
2. **Consumer lag rising** — check consumer health, throttling of downstream dependencies, poison
   messages blocking a partition or session; scale out within ordering constraints.
3. **Replay from a point in time** — which store holds the messages (stream retention, message
   store, outbox), how to replay to one consumer only, how idempotency protects others.
4. **Contract change rollout** — deploy consumers that accept old and new versions first, then
   producers; monitor invalid-message channel.
5. **Partner endpoint down** — circuit breaker state, retry window, when to notify the partner and
   the business.

## Testing integrations

- Contract tests between producer and consumer schemas (consumer-driven where possible).
- Failure injection: kill the consumer mid-message, duplicate messages, reorder them, delay them,
  make the broker unavailable during publish.
- End-to-end synthetic transactions in each environment.
- Load tests that include the broker, not just the API.

See `monitoring-logging` and `azure-observability` for tooling, and `resilience-testing` for
fault injection practice.
