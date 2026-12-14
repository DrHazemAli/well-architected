---
name: azure-messaging-integration
description: >-
  Chooses and designs Azure messaging and integration: Service Bus, Event Grid, Event Hubs,
  Storage queues, API Management and Logic Apps, with reliable-messaging patterns such as
  competing consumers, sessions, dead-lettering, duplicate detection, idempotent handlers,
  claim-check and transactional outbox. Use when the user asks "Service Bus or Event Grid",
  designs queues, topics, events or streaming on Azure, sees duplicate or poison messages,
  or sets up API Management products, policies, versions or gateways.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, service-bus, event-grid, event-hubs, storage-queues, api-management, logic-apps, messaging, integration, outbox, idempotency"
---

# Azure Messaging and Integration

Asynchronous messaging on Azure fails in predictable ways: the wrong service for the data
shape, consumers that are not idempotent, poison messages that loop forever, and dual writes
that lose events. Good looks like this: each flow uses the service built for its data model
(commands, discrete events or streams), every consumer tolerates at-least-once delivery,
failures land in a dead-letter path someone owns, and APIs are fronted by a governed gateway.

## When to use

- Choosing between Service Bus, Event Grid, Event Hubs and Storage queues for a flow.
- Designing queues, topics/subscriptions, sessions, retries and dead-letter handling.
- Fixing duplicates, lost events, out-of-order processing or poison-message loops.
- Publishing APIs through Azure API Management (products, policies, versions, gateways).
- Deciding between Logic Apps and Azure Functions for an integration workflow.

## When not to use

- Generic event-driven or messaging theory with no Azure decision: use `architecture-patterns` or `enterprise-integration-patterns`.
- API resource design, pagination and error formats: use `api-design`.
- Real-time push to browsers (WebSockets, SignalR): use `realtime-systems`.
- Data platform ingestion and analytics design beyond the broker: use `data-platform-architecture` or `azure-data-services`.
- Monitoring brokers and tracing across them: use `azure-observability`.

## Core principles

1. **Classify the data first.** A *command* expects a specific action and must be processed; an *event* reports that something happened and the publisher has no expectation about handling; a *stream* is a time-ordered series for analysis. Service Bus is built for commands, Event Grid for discrete events, Event Hubs for streams.
2. **Assume at-least-once delivery everywhere.** Service Bus, Event Grid and Event Hubs all deliver at least once. Duplicate detection reduces producer duplicates but Service Bus can still deliver a message twice, so every handler must be idempotent.
3. **Ordering is a scoped guarantee.** Service Bus orders within a session, Event Hubs within a partition, Event Grid not at all. Design the key (session ID, partition key) around the entity that needs ordering.
4. **Every failure path ends somewhere owned.** Set `MaxDeliveryCount` and time-to-live deliberately, monitor dead-letter queues, and name who investigates them.
5. **Smart endpoints, dumb pipes.** Keep business rules out of subscription filters and gateway policies; route on metadata and decide in code.
6. **Identity, not keys.** Use Microsoft Entra ID with managed identities and data-plane RBAC roles; avoid connection strings and shared access keys in application config.

## Workflow

1. **Ask the user for the flow shape.** For each flow, collect: command, discrete event or stream; producers and consumers (count, language, hosting); peak rate and message size; ordering needs (per what key); latency tolerance; replay needs; whether a lost or duplicated message costs money; data residency and network isolation needs.
2. **Pick the service per flow** using the decision guide below. Mixing is normal: Microsoft's own example uses Service Bus for orders, Event Hubs for telemetry and Event Grid for "item shipped" reactions in one system.
3. **Pick the tier and topology.**
   - Service Bus: Premium when you need dedicated capacity, private endpoints, customer-managed keys, large messages or Geo-Replication; Standard for most other production; Basic has no duplicate detection. Separate namespaces when environments or workloads need independent capacity and failure boundaries.
   - Event Hubs: size partitions for peak load (Standard tier cannot change partition count after creation; Premium and Dedicated can increase but not decrease).
4. **Design the message contract.** Business-anchored `MessageId` (not a random GUID per retry), correlation ID, schema version, and a session ID or partition key when ordering matters. Keep payloads small; use claim-check for large ones.
5. **Design failure handling.** Choose PeekLock (Service Bus default), `MaxDeliveryCount`, TTL, dead-letter on expiration, retry policy with backoff, and a DLQ triage process (inspect, fix, resubmit or compensate).
6. **Make consumers idempotent.** Choose a technique from [references/reliability-patterns.md](references/reliability-patterns.md): idempotency key store, conditional writes, or natural idempotence.
7. **Close the dual-write gap.** If a service writes to its database and publishes an event, use the transactional outbox.
8. **Front APIs with API Management** when consumers are external or many teams publish APIs: products for access tiers, policies for auth and throttling, versions for breaking changes, revisions for safe non-breaking changes. See [references/api-management.md](references/api-management.md).
9. **Produce**: a flow table (flow, service, entity, key, ordering, retry/DLQ settings, owner), IaC for namespaces and entities (hand off to `azure-iac-bicep`), RBAC assignments, and alert rules on DLQ depth and backlog (hand off to `azure-observability`).

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| A command must be processed, possibly in order, with transactions | Service Bus queue | Peek-lock, DLQ, sessions (FIFO), transactions, duplicate detection |
| One message must reach several independent subscribers with filtering | Service Bus topic + subscriptions | Each subscription behaves like its own queue with optional filters |
| React to Azure resource changes or app state changes, serverless fan-out | Event Grid | Push delivery, filtering, at-least-once with retries and dead-lettering to Blob Storage |
| Consumers cannot expose an endpoint, or need private networking for events | Event Grid pull delivery | HTTP pull with queue-like semantics |
| Telemetry, clickstream, IoT or log streams at high volume; replay; many readers | Event Hubs | Partitioned append-only stream, consumer groups, offsets, Capture |
| Existing Kafka producers/consumers | Event Hubs Kafka endpoint | Reconfigure bootstrap server; no code change for supported Kafka versions |
| Simple work queue, very large backlog (over 80 GB), server-side transaction logs | Storage queue | Cheap and simple; no DLQ, sessions or duplicate detection |
| Need FIFO, dedupe, DLQ, push-style receive, AMQP, sender/receiver RBAC | Service Bus queue over Storage queue | Microsoft's comparison lists these as the reasons to choose Service Bus |
| Designer-first workflow with many SaaS/B2B connectors | Logic Apps (Standard for VNet, multiple workflows, local dev) | 1,400+ connectors; Standard runs single-tenant with VNet integration |
| Code-first orchestration with custom logic | Azure Functions / Durable Functions | Imperative code, can call and be called by Logic Apps |
| External or multi-team API consumers | API Management | Products, subscriptions, policies, versioning, developer portal |

Full comparison tables are in [references/service-selection.md](references/service-selection.md).

## Patterns and anti-patterns

**Idempotent Service Bus consumer with explicit settlement (C#)**

```csharp
// dotnet add package Azure.Messaging.ServiceBus Azure.Identity
await using var client = new ServiceBusClient(
    "<namespace>.servicebus.windows.net", new DefaultAzureCredential());

await using ServiceBusProcessor processor = client.CreateProcessor("orders",
    new ServiceBusProcessorOptions { AutoCompleteMessages = false, MaxConcurrentCalls = 8 });

processor.ProcessMessageAsync += async args =>
{
    var msg = args.Message;
    if (!OrderCommand.TryParse(msg.Body, out var cmd))
    {
        // Poison: will never succeed, so do not burn retries.
        await args.DeadLetterMessageAsync(msg, "SchemaInvalid", "Body failed validation");
        return;
    }
    // Idempotency: the business key decides, not the delivery.
    if (await processedStore.TryMarkAsync(msg.MessageId))   // atomic insert-if-absent
        await orders.ApplyAsync(cmd);
    await args.CompleteMessageAsync(msg);
};
processor.ProcessErrorAsync += args => { logger.LogError(args.Exception, "SB error"); return Task.CompletedTask; };
await processor.StartProcessingAsync();
```

```text
✅ Business-anchored MessageId (e.g. "order-12345/payment") so duplicate detection and the
   handler's idempotency store both recognise a resend.
❌ new Guid() per send attempt: every retry looks like a new message, so dedupe never fires.

✅ Dead-letter immediately on non-transient errors (bad schema, unknown tenant).
❌ Throwing on everything: the message is abandoned and retried until MaxDeliveryCount,
   delaying other work and hiding the real error.

✅ Reuse one ServiceBusClient / sender / processor for the app's lifetime.
❌ Creating a client per message: new AMQP connection each time, slow and exhausts resources.

✅ SessionId = the entity that needs order (orderId, accountId).
❌ One session for the whole queue: ordering is kept but parallelism collapses to one receiver.

✅ Save business row + outbox row in one transaction, relay later.
❌ Save to the database, then publish: a crash in between loses the event.
```

**Python receiver with managed identity**

```python
# pip install azure-servicebus azure-identity
from azure.identity import DefaultAzureCredential
from azure.servicebus import ServiceBusClient

with ServiceBusClient("<namespace>.servicebus.windows.net", DefaultAzureCredential()) as client:
    with client.get_queue_receiver("orders", max_wait_time=30) as receiver:
        for msg in receiver:
            try:
                handle_idempotently(msg)          # your code
                receiver.complete_message(msg)
            except NonTransientError:
                receiver.dead_letter_message(msg)
            # Unhandled transient errors: let the lock expire or call abandon_message(msg)
```

More patterns (sessions, claim-check, outbox, Event Hubs checkpointing, Storage queue poison
handling) with code are in [references/reliability-patterns.md](references/reliability-patterns.md).

## Checklist

- [ ] Each flow is classified as command, discrete event or stream, and mapped to one service with a written reason.
- [ ] Handlers are idempotent; the idempotency key is a business identifier, not a delivery attribute.
- [ ] Service Bus entities set `MaxDeliveryCount`, TTL and dead-letter on expiration deliberately; DLQ depth has an alert and an owner.
- [ ] Duplicate detection is enabled (Standard/Premium) where producers may resend, with the smallest window that covers the resend horizon.
- [ ] Ordering requirements map to sessions (Service Bus) or partition keys (Event Hubs); Event Grid flows do not assume order.
- [ ] Event Hubs partition count covers peak load; consumers checkpoint to a dedicated storage container per consumer group.
- [ ] Large payloads use claim-check with a defined retention that outlives message TTL.
- [ ] Database write + publish uses a transactional outbox (or a framework that implements it).
- [ ] Clients authenticate with managed identity and least-privilege data roles (Sender, Receiver); no connection strings in config.
- [ ] Production Service Bus namespaces needing private connectivity use Premium with private endpoints and public access disabled.
- [ ] Clients are long-lived singletons with retry policies for transient faults.
- [ ] APIs in API Management use products and subscriptions, version sets for breaking changes, and revisions for non-breaking changes.
- [ ] Namespaces, entities, subscriptions and role assignments are deployed as code.

## Sharp edges

- **Duplicate detection "accepts" duplicates silently.** The send succeeds but the message is dropped, so a resend with the same `MessageId` and a *different* body is lost. Use a new `MessageId` when content changes.
- **Duplicate detection window costs throughput.** All IDs in the window are matched on every send. Default is 10 minutes (range 20 seconds to 7 days); keep it as small as the resend horizon allows.
- **Partitioned entities change dedupe semantics.** With partitioning, uniqueness is `MessageId + PartitionKey`; Microsoft does not recommend combining deduplication, batching and partitioning.
- **Lock lost mid-processing.** Symptom: `MessageLockLost`, then a duplicate. Cause: processing longer than the entity's lock duration (set `lockDuration` explicitly; the ARM schema caps it at 5 minutes). Fix: automatic lock renewal (processor or `AutoLockRenewer`), shorter work units, or idempotency.
- **Sessions limit parallelism.** One active receiver per session; too few distinct session IDs throttles throughput.
- **Event Hubs partition count is fixed on Standard.** Under-sizing forces a new event hub and migration. Sending directly to a partition reduces availability to partition level.
- **Event Hubs retention is not storage.** Events expire on schedule (Standard max 7 days, Premium/Dedicated max 90 days) and cannot be deleted individually; use Capture for long-term retention.
- **Event Grid drops undeliverable events** when there are no subscribers or retries are exhausted, unless dead-lettering is configured.
- **Storage queues have no DLQ.** Check `DequeueCount` and move poison messages to your own queue; message size limit is 64 KB.
- **Outbox TTL shorter than an outage loses events.** If outbox documents expire before the relay publishes them, they are gone; Microsoft's Cosmos DB sample suggests days, not minutes.
- **JMS on Service Bus has limits.** The Well-Architected service guide notes sessions are unavailable through the JMS API.

## Related skills

- `azure-observability` — metrics, DLQ alerts and distributed tracing across producers and consumers.
- `azure-iac-bicep` — deploying namespaces, entities, APIM and role assignments as code.
- `azure-identity-security` — managed identities, RBAC and private endpoints in depth.
- `enterprise-integration-patterns` — vendor-neutral routing, transformation and saga patterns.
- `reliability-engineering` and `mission-critical-architecture` — retries, timeouts and multi-region messaging.
- `api-design` — contract design for the APIs you publish through API Management.

## Reference files

| File | Read it when |
|------|--------------|
| [references/service-selection.md](references/service-selection.md) | You need the full comparison of Service Bus, Event Grid, Event Hubs, Storage queues, Logic Apps and Functions |
| [references/reliability-patterns.md](references/reliability-patterns.md) | You are implementing sessions, DLQ triage, dedupe, idempotency, claim-check, outbox or Event Hubs checkpointing |
| [references/api-management.md](references/api-management.md) | You are designing APIM products, policies, versioning, revisions, tiers or gateways |

## Sources

- [Choose between Azure messaging services: Event Grid, Event Hubs, and Service Bus](https://learn.microsoft.com/azure/event-grid/compare-messaging-services) — events vs messages, comparison table, using services together.
- [Asynchronous messaging options (Azure Architecture Center)](https://learn.microsoft.com/azure/architecture/guide/technology-choices/messaging) — commands vs events, broker features, design considerations.
- [Storage queues and Service Bus queues compared and contrasted](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-azure-and-service-bus-queues-compared-contrasted) — when to use each, limits.
- [Service Bus advanced features](https://learn.microsoft.com/azure/service-bus-messaging/advanced-features-overview) — sessions, DLQ, deferral, transactions, geo-replication.
- [Service Bus duplicate detection](https://learn.microsoft.com/azure/service-bus-messaging/duplicate-detection) — MessageId, window, partitioning, tiers.
- [Azure Well-Architected Framework: Azure Service Bus](https://learn.microsoft.com/azure/well-architected/service-guides/azure-service-bus) — configuration recommendations by pillar.
- [Features and terminology in Azure Event Hubs](https://learn.microsoft.com/azure/event-hubs/event-hubs-features) — partitions, consumer groups, checkpointing, retention.
- [Competing Consumers pattern](https://learn.microsoft.com/azure/architecture/patterns/competing-consumers), [Claim-Check pattern](https://learn.microsoft.com/azure/architecture/patterns/claim-check), [Transactional Outbox with Azure Cosmos DB](https://learn.microsoft.com/azure/architecture/databases/guide/transactional-outbox-cosmos).
- [Designing Azure Functions for identical input](https://learn.microsoft.com/azure/azure-functions/functions-idempotent) — idempotency techniques.
- [Azure Service Bus client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/messaging.servicebus-readme) and [for Python](https://learn.microsoft.com/python/api/overview/azure/servicebus-readme) — SDK usage.
- [What is Azure API Management?](https://learn.microsoft.com/azure/api-management/api-management-key-concepts) and [Versions in API Management](https://learn.microsoft.com/azure/api-management/api-management-versions).
- API Management policy references: [rate-limit-by-key](https://learn.microsoft.com/azure/api-management/rate-limit-by-key-policy), [validate-azure-ad-token](https://learn.microsoft.com/azure/api-management/validate-azure-ad-token-policy), [authenticate to Azure OpenAI with managed identity](https://learn.microsoft.com/azure/api-management/api-management-authenticate-authorize-azure-openai).
- [Service Bus queue Bicep reference](https://learn.microsoft.com/azure/templates/microsoft.servicebus/namespaces/queues) and [Azure Functions queue trigger poison messages](https://learn.microsoft.com/azure/azure-functions/functions-bindings-storage-queue-trigger).
- [Choose integration and automation services (Functions vs Logic Apps)](https://learn.microsoft.com/azure/azure-functions/functions-compare-logic-apps-ms-flow-webjobs) and [Standard vs Consumption logic apps](https://learn.microsoft.com/azure/logic-apps/single-tenant-overview-compare).
