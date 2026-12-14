# Service selection: Azure messaging and integration

Use this file when the decision table in `SKILL.md` is not enough. All facts come from the
Microsoft Learn pages listed in the skill's Sources section; re-check limits there before
quoting numbers to a customer, because tiers and limits change.

## 1. Events versus messages

Microsoft distinguishes two things a service can deliver:

- **Event**: a lightweight notification of a condition or state change. The publisher has
  no expectation about how it is handled. Events are either *discrete* (an actionable state
  change, ideal for serverless) or part of a *time-ordered series* (analysable telemetry).
- **Message**: raw data produced to be consumed or stored elsewhere. A contract exists
  between publisher and consumer; the publisher often expects work to be done.

The Architecture Center adds the *command* framing: a command requests a specific action, must
be delivered at least once, and usually must not be processed more than once.

## 2. Event Grid, Event Hubs, Service Bus

| Criterion | Event Grid | Event Hubs | Service Bus |
|-----------|-----------|------------|-------------|
| Primary purpose | Reactive event routing | Big data streaming and ingestion | Enterprise transactional messaging |
| Data model | Discrete events | Time-ordered event streams | High-value messages / commands |
| Delivery | At least once | At least once | At least once; at most once with ReceiveAndDelete |
| Ordering | Not guaranteed | Per partition | FIFO with sessions |
| Transactions, duplicate detection | No | No | Yes |
| Dead-lettering | Yes (to Blob Storage) | No | Yes (per queue and subscription) |
| Replay / capture | No | Yes (offsets, Capture) | No |
| Protocols | HTTP, MQTT | AMQP, Kafka, HTTP | AMQP, HTTP (JMS 2.0 supported) |
| Delivery model | Push (webhooks, Functions, Logic Apps) or HTTP pull | Pull; consumer manages its cursor | Pull with peek-lock; SDKs and Functions trigger hide polling |
| Typical use | React to status changes, Azure resource events, serverless | Telemetry, distributed streaming, real-time analytics | Order processing, financial transactions, workflows |

### Combining them

- **Side by side**: Service Bus for orders, Event Hubs for site telemetry, Event Grid for
  "item shipped" reactions.
- **Pipeline**: Event Grid reacts to events from the other services, for example to
  stream Event Hubs data into an analytics store.
- **Service Bus to Event Grid**: when a queue has messages but no listener, an Event Grid
  notification can start a function or logic app to drain it instead of constant polling.
- **Event Grid to Service Bus**: Event Grid filters by metadata; workflow events go to a
  Service Bus queue for guaranteed processing, notifications go to Logic Apps.

If a flow needs strictly ordered processing, transactions or duplicate detection, use
Service Bus rather than Event Grid.

## 3. Storage queues versus Service Bus queues

| Criterion | Storage queues | Service Bus queues |
|-----------|----------------|--------------------|
| Ordering | Typically FIFO but not guaranteed (for example after a visibility timeout) | FIFO with sessions |
| Delivery | At least once | At least once (PeekLock, default); at most once (ReceiveAndDelete) |
| Max message size | 64 KB (48 KB when Base64-encoded) | 256 KB, 1 MB or 100 MB depending on tier (header up to 64 KB) |
| Max queue size | Up to the storage account capacity (5 PiB) | 1 GB to 80 GB depending on tier and partitioning |
| Dead-lettering | No; check `DequeueCount` and move messages yourself | Automatic DLQ |
| Duplicate detection | No | Yes, by `MessageId` |
| Sessions, transactions | No | Yes |
| Lease/lock | 30 s default, up to 7 days, per message, renewable | Set per queue (`lockDuration`, maximum 5 minutes in the ARM schema), manual or automatic renewal |

**Choose Storage queues** when the backlog can exceed 80 GB, when workers need to record
processing progress in the message, or when you need server-side logs of all queue
transactions.

**Choose Service Bus queues** when you need any of: receive without polling (long-polling
over AMQP/TCP), guaranteed FIFO, automatic duplicate detection, parallel long-running streams
via session IDs, transactional send/receive of multiple messages, messages larger than 64 KB,
separate sender and receiver permissions through RBAC, AMQP 1.0, a future move to
publish-subscribe, at-most-once or at-least-once without building infrastructure, or batch
send and receive.

## 4. Service Bus feature map

| Feature | What it gives you | Design note |
|---------|-------------------|-------------|
| Queues | Point-to-point, competing consumers | Default choice for commands |
| Topics and subscriptions | Publish-subscribe; each subscription acts like a queue | Keep filters simple; route on properties |
| Sessions | FIFO per `SessionId`, exclusive handling, stored session state | One active receiver per session |
| Dead-letter queue | Sub-queue per queue/subscription, with reason annotations | Triggered by exceeding `MaxDeliveryCount`, TTL expiry (if enabled) or explicit dead-lettering |
| Scheduled delivery | Message becomes visible at a set time; cancellable | Use for delayed retries and reminders |
| Deferral | Receiver postpones a message; retrieve later by sequence number | Keep the sequence number or the message is stranded |
| Transactions | Group operations across entities in one scope | Local to the namespace |
| Auto-forwarding | Chain a queue/subscription to another queue/topic in the same namespace | Moves are transactional |
| Auto-delete on idle | Delete an entity after an idle interval (minimum 5 minutes) | Useful for temporary reply queues |
| Duplicate detection | Drop resends with the same `MessageId` inside the window | Standard and Premium only |
| Geo-Replication (Premium) | Replicates metadata and data to secondary regions | Promotion is customer-initiated; rehearse it |
| Geo-Disaster Recovery | Metadata-only recovery | Use only when losing in-flight data is acceptable |

### Tier guidance from the Well-Architected service guide

- Choose **Premium** for dedicated capacity, guaranteed performance, native regional
  replication, private endpoints and customer-managed keys. Configure autoscale with
  minimum, maximum and default messaging units.
- Zone redundancy is automatic for Basic, Standard and Premium in regions with availability
  zones.
- Do not pay for a higher tier if the design does not need its features.

## 5. Event Hubs essentials

- **Partitions**: choose at least as many as needed for peak load. Starting estimates
  from Microsoft: roughly 1 MB/s ingress and 2 MB/s egress per partition on Standard, and
  1–2 MB/s ingress and 2–5 MB/s egress on Premium and Dedicated. Divide expected ingress and
  egress by these rates and take the larger result; validate with load tests.
- **Changing partitions**: not possible after creation on Standard; Premium and Dedicated
  can increase (never decrease). Partition count does not affect price.
- **Partition key**: hashed to a partition, keeps related events together and in order.
  Without a key, assignment is round-robin. Avoid sending directly to a partition.
- **Consumer groups**: every event hub has `$Default`. Use one consumer group per
  independent reader application. One active reader per partition per consumer group is the
  normal model; partition count is the maximum parallelism per consumer group.
- **Checkpointing**: the consumer's responsibility. Use the SDK processor clients
  (`EventProcessorClient` in .NET/Java, `EventHubConsumerClient` with a checkpoint store in
  Python/JavaScript). Use a dedicated storage container per consumer group in the same region,
  and disable hierarchical namespace, soft delete and versioning on that account.
- **Retention**: default 1 hour; maximum 7 days on Standard, 90 days on Premium and
  Dedicated. Use **Capture** (Avro by default) to land data in Blob Storage or Data Lake for
  long-term storage.
- **Kafka**: Kafka clients (1.0 and later) work by pointing the bootstrap server at the
  namespace.

## 6. Logic Apps versus Azure Functions

| Dimension | Azure Functions (Durable Functions) | Azure Logic Apps |
|-----------|-------------------------------------|------------------|
| Development | Code-first (imperative) | Designer-first (declarative); Standard also offers code-first options |
| Connectivity | About a dozen built-in bindings plus custom bindings | 1,400+ prebuilt connectors, Enterprise Integration Pack for B2B, custom connectors |
| Monitoring | Application Insights | Run history, Azure Monitor Logs, Application Insights for Standard |
| Execution | Local or cloud | Azure; Standard can also run on infrastructure you control |

They combine well: logic apps can call functions and functions can call logic app workflows.

### Logic Apps Standard versus Consumption

| Area | Consumption | Standard |
|------|-------------|----------|
| Hosting | Multitenant | Single-tenant, App Service Environment v3, or hybrid |
| Workflows per resource | One | Many, sharing compute |
| Stateful / stateless | Stateful only | Both (choose at creation; changing later breaks runs) |
| Built-in connectors | Fewer | More (Service Bus, Event Hubs, Blob, Cosmos DB, SQL run in-process) |
| Network isolation | Not described for Consumption | VNet integration and private endpoints |
| Local development | No local run described | VS Code extension runs workflows locally |
| Pricing | Pay per execution | Hosting plan and pricing tier |

Prefer **Standard** for enterprise integration that needs private networking, many related
workflows, or local development and CI/CD. Use stateless workflows only for small payloads
(Microsoft cites best performance under 64 KB total) where callers can resubmit interrupted
runs.

## 7. API Management in the picture

Put API Management in front of HTTP APIs when you need a single governed entry point:
subscription keys or OAuth validation, rate limits, versioning, transformation, a developer
portal, or self-hosted gateways close to backends. Messaging services are not replacements for
an API gateway, and an API gateway does not give you durable, retryable delivery. See
[api-management.md](api-management.md).
