---
name: enterprise-integration-patterns
description: >-
  Designs reliable integrations between enterprise systems using Enterprise Integration Patterns
  (channels, routing, transformation, endpoints) and modern patterns: transactional outbox,
  inbox and idempotent receiver, change data capture, sagas, API-led layering, event notification
  vs event-carried state transfer, plus failure handling and observability. Use when the user is
  connecting systems, choosing queues vs events vs APIs, fixing dual writes or duplicate messages,
  designing a saga, or debugging message flows.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, integration, messaging, eip, outbox, idempotency, saga, cdc, event-driven"
---

# Enterprise Integration Patterns

Enterprise systems are integrated, not built in isolation: an order touches CRM, ERP, payments,
warehouse and analytics. Good integration makes each connection explicit, loosely coupled,
reliable under failure and observable end to end. The vocabulary comes from *Enterprise
Integration Patterns* (Hohpe and Woolf); the reliability patterns (outbox, idempotent consumer,
saga) close the gaps that distributed systems open.

## When to use

- Connecting two or more systems you own or do not own (SaaS, ERP, legacy, partners).
- Choosing between synchronous APIs, queues, publish/subscribe and event streams.
- Fixing lost events, duplicate processing, out-of-order messages or poison messages.
- Designing a multi-step business process that spans services (saga, process manager).
- Introducing change data capture from a legacy database.
- Reviewing an integration design for failure handling and observability.

## When not to use

- Designing the API surface itself (resources, versioning, pagination): use `api-design`.
- Deciding service boundaries and which context owns which data: use `strategic-ddd`.
- Azure service selection and configuration details: use `azure-messaging-integration`.
- Bulk analytics pipelines and lakehouse design: use `data-platform-architecture`.
- WebSockets, presence and live updates to users: use `realtime-systems`.
- Strangling a legacy system as a programme: use `legacy-modernization`.

## Core principles

1. **Choose the style per interaction.** Synchronous request/reply when the caller needs the
   answer now; messaging when the work can complete later or the receiver may be down; events
   when the producer should not know who reacts.
2. **Commands and events are different contracts.** A command asks one receiver to do something
   and must be processed exactly once in effect. An event states a fact; zero or many
   subscribers react. Do not send "passive-aggressive commands" disguised as events.
3. **Assume at-least-once delivery.** Exactly-once delivery is not practical across distributed
   systems; aim for *effectively-once processing*: at-least-once delivery plus idempotent
   consumers.
4. **Never dual-write.** Writing to a database and then publishing to a broker in two steps will
   eventually lose or invent events. Use a transactional outbox or change data capture.
5. **Make ordering explicit.** Order is guaranteed only within a partition, session or key. Design
   which key orders what, and reject stale messages with versions where order matters.
6. **Protect your model at the boundary.** Translate external formats at the edge (message
   translator, anti-corruption layer). Do not let a partner's schema leak through your domain.
7. **Every message is traceable.** Message ID, correlation ID, causation ID and a trace context
   travel with each message; every hop logs them.

## Workflow

### 1. Map the integration

Ask or find out:

- Which systems take part, who owns each, and which can you change?
- For each interaction: who initiates, what data moves, how fresh must it be, what volume and
  peak rate, and what happens to the business if it is late, lost or duplicated?
- Which system is the source of truth for each piece of data?
- Existing middleware and brokers (API gateway, iPaaS, broker, ESB) and team skills.
- Compliance constraints: data residency, PII, retention, audit.

Produce an interaction table: `from -> to | trigger | data | style | latency need | volume |
consequence of loss/duplicate`.

### 2. Choose the style for each interaction

Use the [decision guide](#decision-guide). Record the choice and its consistency model
(strong, eventual within N seconds) in an ADR (`architecture-governance`).

### 3. Design the contracts

- Name messages in the ubiquitous language of the producing context (`OrderPlaced`, not
  `OrderTableRowInserted`).
- Choose **event notification** (small event, consumers call back for details) or
  **event-carried state transfer** (event carries the state consumers need). See the trade-offs
  in [references/eip-catalog.md](references/eip-catalog.md#events-notification-vs-state-transfer).
- Use a standard envelope (for example CloudEvents: required `id`, `source`, `specversion`,
  `type`; optional `time`, `subject`, `dataschema`) and put a schema version in the type or a header.
- Publish schemas in a registry or repository; evolve them additively; never reuse a field with
  new meaning.

### 4. Make delivery reliable

- Producer side: transactional outbox or CDC; stable message IDs set by the producer.
- Consumer side: idempotent receiver (inbox table or natural idempotency), retries with backoff
  for transient errors, dead-letter channel for poison messages, and alerting on the DLQ.
- Ordering: choose the partition/session key; use sequence numbers or versions to drop stale
  updates.
- Detail and code: [references/reliable-messaging.md](references/reliable-messaging.md).

### 5. Coordinate multi-step processes

- One service, one database: local transaction. Do not distribute what can stay local.
- Several services: saga with compensations. Few steps and few participants: choreography.
  Many steps, branching or frequent change: orchestration (process manager).
- Identify the pivot transaction; make steps after it retryable and idempotent.
- Detail: [references/sagas.md](references/sagas.md).

### 6. Design failure handling and observability

- For each hop: timeout, retry policy, circuit breaker, DLQ, replay procedure.
- Metrics per channel: throughput, age of oldest message, consumer lag, DLQ depth,
  duplicate-detected count, end-to-end latency.
- Distributed tracing across async hops; correlation ID in every log line.
- Runbooks for "DLQ is growing", "consumer lag rising", "replay from date X".
- Detail: [references/integration-observability.md](references/integration-observability.md).

### 7. Produce the deliverables

- Integration context diagram (C4 system context or landscape) with labelled flows.
- Interaction table from step 1 with chosen style and pattern names.
- Message contracts and schema location.
- Failure-mode table: what fails, how it is detected, how it recovers, who is paged.
- ADRs for the style choices and any saga design.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| Caller needs the result to continue (price, availability, auth) | Synchronous API with timeout and fallback | Messaging adds latency and complexity for no benefit |
| Work can finish later, receiver may be down, or load is spiky | Queue (point-to-point) carrying a command | Temporal decoupling and load levelling |
| Several independent systems react to a fact | Publish/subscribe topic carrying an event | Producer does not know or wait for consumers |
| High-volume telemetry, clickstream, or replayable history | Event stream (partitioned log) | Ordered per partition, retained, replayable |
| Consumers need data even when the producer is down | Event-carried state transfer | Consumers keep a local copy; no callback |
| Data is large or changes often and consumers need little | Event notification plus query API, or Claim Check for large payloads | Avoids bloated events and stale copies |
| Must publish when a DB row changes and you own the code | Transactional outbox | Atomic with the business write |
| Must publish changes from a database you cannot change | Change data capture | Reads the log; no code changes in the source |
| Multi-service process with 2–4 steps, stable | Choreographed saga | No central coordinator to build and run |
| Multi-service process with many steps, branches or timeouts | Orchestrated saga / process manager | Flow is explicit, testable and observable |
| External or legacy model differs from yours | Message translator / anti-corruption layer at the boundary | Keeps your model clean |
| Many channels, mixed protocols across the enterprise | API-led layering (system, process, experience APIs) plus a broker for events | Reuse system APIs; isolate consumers from back-ends |
| Message order matters per entity | Partition/session key = entity ID, plus version checks | Ordering is only per key |
| Duplicates would charge money or ship goods twice | Idempotent receiver with an atomic dedup record | Broker dedup windows do not cover redelivery |

## Patterns and anti-patterns

```text
✅ Order service writes the order and an OrderPlaced row to its outbox table in one transaction;
   a relay publishes outbox rows to the broker and marks them sent.
❌ Order service commits the order, then calls broker.publish(). A crash between the two loses
   the event; a retry after a timeout publishes it twice.

✅ Consumer inserts the message ID into processed_messages inside the same transaction as its
   side effect; a unique-key violation means "already done, acknowledge and skip".
❌ Consumer checks a cache for the ID, then processes, then sets the cache. Two competing
   consumers both pass the check.

✅ Event OrderPlaced { orderId, customerId, lines[], total, version } for consumers that must
   work while Orders is down (event-carried state transfer).
❌ Event "PleaseShipOrder" broadcast on a topic: a command pretending to be an event, with
   no guarantee exactly one handler acts.

✅ Poison message moves to the dead-letter channel after N attempts; an alert fires; a runbook
   explains inspection, fix and resubmission.
❌ Infinite retry loop that blocks the partition and hides the failure.
```

## Checklist

- [ ] Every interaction has a stated style, consistency model and owner.
- [ ] No dual writes: every "save and publish" uses an outbox or CDC.
- [ ] Every message has a producer-assigned stable ID, a correlation ID and a schema version.
- [ ] Every consumer is idempotent (natural idempotency or atomic dedup record); dedup retention
      covers the maximum redelivery window including DLQ resubmission.
- [ ] Ordering requirements are written down with the key that provides them.
- [ ] Retries use backoff with jitter and a cap; non-transient errors go straight to DLQ.
- [ ] Every queue/subscription has a dead-letter channel, a DLQ depth alert and a replay runbook.
- [ ] Sagas list compensations for each compensable step and identify the pivot.
- [ ] External formats are translated at the boundary; no partner schema in the domain model.
- [ ] Schemas are published and evolve additively; breaking changes get a new type or version.
- [ ] Traces span async hops; dashboards show lag, age of oldest message and DLQ depth.
- [ ] Large payloads use Claim Check instead of oversized messages.

## Sharp edges

- **Dual write** — symptom: downstream systems occasionally miss orders; cannot reproduce. Cause:
  publish after commit without atomicity. Fix: transactional outbox or CDC.
- **Trusting broker deduplication** — symptom: double charges after consumer crashes. Cause:
  send-side duplicate detection works in a time window and does not stop redelivery. Fix:
  idempotent consumer; keep broker dedup as an extra layer only.
- **Dedup records deleted too early** — symptom: duplicates after DLQ resubmission days later.
  Fix: retention at least as long as the longest redelivery path.
- **Outbox TTL or cleanup shorter than outage** — symptom: events lost after a long broker outage.
  Fix: retain unsent rows until published; alert when the backlog stops shrinking.
- **Global ordering assumptions** — symptom: "updated" processed before "created". Cause: order
  is per partition only. Fix: key by entity; carry versions; drop stale updates.
- **Choreography spaghetti** — symptom: nobody can explain the end-to-end flow; cyclic event
  chains. Fix: move to an orchestrator for that process; document the flow.
- **Compensations that cannot compensate** — symptom: email already sent, money already moved.
  Fix: order steps so irreversible actions come after the pivot; use semantic locks or pending
  states.
- **Canonical data model for everything** — symptom: a central schema team blocks every change.
  Fix: published language per bounded context; translate at boundaries; keep canonical models
  small and limited to genuinely shared concepts.
- **Smart pipes** — symptom: business rules live in the ESB/iPaaS mappings. Fix: keep routing and
  translation in the middleware, business rules in the owning service.

## Related skills

- `api-design` — synchronous contracts, webhooks and API versioning.
- `strategic-ddd` — bounded contexts, context maps and published language.
- `architecture-patterns` — event sourcing, CQRS and tactical patterns.
- `azure-messaging-integration` — Service Bus, Event Grid, Event Hubs, Logic Apps, API Management.
- `reliability-engineering`, `mission-critical-architecture` — retries, timeouts, failure modes.
- `monitoring-logging`, `azure-observability` — tracing and dashboards for message flows.
- `legacy-modernization` — strangler fig and CDC-based migration.
- `data-platform-architecture` — analytical integration and streaming into a data platform.

## Reference files

| File | Read it when |
|------|--------------|
| [references/eip-catalog.md](references/eip-catalog.md) | You need the classic EIP vocabulary, API-led layering, or event style trade-offs |
| [references/reliable-messaging.md](references/reliable-messaging.md) | Implementing outbox, CDC, idempotent receiver, ordering or DLQ handling |
| [references/sagas.md](references/sagas.md) | Designing a multi-service process with compensations |
| [references/integration-observability.md](references/integration-observability.md) | Adding tracing, metrics, alerts and runbooks for integrations |

## Sources

- [Enterprise Integration Patterns: messaging pattern catalogue](https://www.enterpriseintegrationpatterns.com/patterns/messaging/) — channel, construction, routing, transformation, endpoint and system management patterns.
- [What do you mean by "Event-Driven"? (Martin Fowler)](https://www.martinfowler.com/articles/201701-event-driven.html) — event notification, event-carried state transfer, event sourcing, CQRS trade-offs.
- [Transactional Outbox pattern with Azure Cosmos DB (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/databases/guide/transactional-out-box-cosmos) — dual-write problem, change feed relay, ordering, at-least-once, TTL risk.
- [Idempotent Consumer pattern (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/patterns/idempotent-consumer) — effectively-once processing, dedup store, atomic record, retention, concurrency.
- [Saga pattern (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/patterns/saga) — choreography vs orchestration, pivot transactions, anomalies and countermeasures.
- [Asynchronous messaging options (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/messaging) — commands vs events, Service Bus vs Event Grid vs Event Hubs, DLQ, sessions.
- [Cloud design patterns catalogue (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/patterns/) — Claim Check, Competing Consumers, Messaging Bridge, Sequential Convoy and others.
- [Anti-Corruption Layer pattern (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer) — translation at the boundary.
- [Integration architecture: get started (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/integration/integration-get-started) — Azure Integration Services roles.
- [CloudEvents specification](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) — envelope attributes and `source` + `id` uniqueness.
- [Debezium Outbox Event Router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html) — CDC-based outbox relay.
- [API-led connectivity (Salesforce Trailhead)](https://trailhead.salesforce.com/en/content/learn/modules/application-networks-and-api-led-connectivity-in-mulesoft/explore-api-led-connectivity) — system, process and experience API layers.
