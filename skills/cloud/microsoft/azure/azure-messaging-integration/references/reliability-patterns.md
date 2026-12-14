# Reliable messaging patterns on Azure

Patterns, settings and code for consumers that survive at-least-once delivery, crashes and
poison messages. Code uses `DefaultAzureCredential`; grant the app identity the Azure Service
Bus Data Sender or Data Receiver role on the entity or namespace instead of using connection
strings.

## 1. Entity settings as code (Bicep)

Set the reliability knobs explicitly so they are reviewed, not inherited from defaults.

```bicep
param namespaceName string
param location string = resourceGroup().location

resource sb 'Microsoft.ServiceBus/namespaces@2024-01-01' = {
  name: namespaceName
  location: location
  sku: {
    name: 'Standard'          // Premium for private endpoints, CMK, dedicated capacity
    tier: 'Standard'
  }
  properties: {
    disableLocalAuth: true    // Entra ID only; no SAS keys
    minimumTlsVersion: '1.2'
  }
}

resource orders 'Microsoft.ServiceBus/namespaces/queues@2024-01-01' = {
  parent: sb
  name: 'orders'
  properties: {
    lockDuration: 'PT1M'                       // longer than typical processing time
    maxDeliveryCount: 10                       // then dead-letter
    requiresDuplicateDetection: true           // Standard/Premium only
    duplicateDetectionHistoryTimeWindow: 'PT10M'
    requiresSession: false                     // true when per-key FIFO is required
    deadLetteringOnMessageExpiration: true
    defaultMessageTimeToLive: 'P14D'
  }
}
```

`requiresSession` and `requiresDuplicateDetection` are design decisions made at creation
time; plan them up front rather than expecting to toggle them on a live entity.

## 2. Competing consumers

Many instances read from one queue; the broker hands each message to one of them.

- The order in which instances receive messages is not guaranteed. Use sessions when order
  matters, or design handlers to be order-independent.
- With peek-lock, a failed instance's message becomes visible again and another instance
  retries it. This is why handlers must be idempotent.
- Poison messages must not return to the queue forever: rely on `MaxDeliveryCount` to move
  them to the dead-letter queue, and dead-letter explicitly on non-transient errors.
- One queue can become a bottleneck at very high volume. Partition by producer or load
  balance across queues if load tests show it.
- When the producer needs a result, correlate replies (reply queue plus correlation ID)
  instead of assuming a direct channel.

Scale consumers on queue length (for example KEDA on Container Apps or AKS, or the
Functions Service Bus trigger) rather than CPU.

## 3. Sessions for ordered processing

A session groups messages with the same `SessionId` and gives one receiver an exclusive
lock on that group, so messages are processed FIFO. Session state can store progress so
another receiver resumes after a failure.

```python
from azure.identity import DefaultAzureCredential
from azure.servicebus import ServiceBusClient, ServiceBusMessage, AutoLockRenewer

ns = "<namespace>.servicebus.windows.net"
with ServiceBusClient(ns, DefaultAzureCredential()) as client:
    with client.get_queue_sender("account-events") as sender:
        sender.send_messages(ServiceBusMessage('{"op":"debit","amount":10}', session_id="acct-42"))

    # session_id=None would take the next available session instead.
    renewer = AutoLockRenewer()
    with client.get_queue_receiver("account-events", session_id="acct-42") as receiver:
        renewer.register(receiver, receiver.session, max_lock_renewal_duration=300)
        for msg in receiver.receive_messages(max_message_count=10, max_wait_time=5):
            apply_in_order(msg)          # your code
            receiver.complete_message(msg)
    renewer.close()
```

Design rules:

- Choose the session key as the smallest entity that needs order (account, order, device).
  Many distinct keys keep parallelism high; one key serialises everything.
- With sessions plus partitioning, the partition key and session ID must be the same.
- Sessions are unavailable through the JMS API.

## 4. Dead-letter queue (DLQ) triage

Messages land in the DLQ when they exceed `MaxDeliveryCount`, when their TTL expires and
dead-lettering on expiration is enabled, or when a receiver dead-letters them explicitly.
Each carries a reason.

Read the DLQ with a receiver scoped to the sub-queue:

```csharp
ServiceBusReceiver dlq = client.CreateReceiver("orders",
    new ServiceBusReceiverOptions { SubQueue = SubQueue.DeadLetter });
ServiceBusReceivedMessage m = await dlq.ReceiveMessageAsync();
Console.WriteLine($"{m.MessageId} {m.DeadLetterReason} {m.DeadLetterErrorDescription}");
```

```python
from azure.servicebus import ServiceBusSubQueue
with client.get_queue_receiver("orders", sub_queue=ServiceBusSubQueue.DEAD_LETTER) as dlq:
    for m in dlq.receive_messages(max_message_count=20, max_wait_time=5):
        print(m.message_id, m.dead_letter_reason, m.dead_letter_error_description)
```

Triage runbook:

1. Alert on dead-letter message count per entity (see `azure-observability`).
2. Group by `DeadLetterReason`; fix the root cause first (schema bug, missing reference
   data, downstream outage).
3. Resubmit fixed messages to the main entity with the **same business `MessageId`** only if
   the duplicate detection window has passed or the handler is idempotent; otherwise send
   a compensating action. Microsoft notes some DLQ messages cannot be reprocessed and need a
   compensating action.
4. Complete the DLQ copy after resubmission; automate cleanup so DLQs do not grow without
   bound.

## 5. Duplicate detection

- Works on the application-set `MessageId` inside a configurable window (default 10 minutes,
  minimum 20 seconds, maximum 7 days). A duplicate send *succeeds* but the message is dropped.
- Anchor `MessageId` to the business operation (`"12345.2017/payment"` style) so a retry after
  a timeout produces the same ID.
- Larger windows reduce throughput; keep the window small on high-throughput entities.
- Scheduled messages are included in detection.
- With partitioning enabled, uniqueness is `MessageId + PartitionKey`; avoid combining
  deduplication with batching on partitioned entities.
- Not available on the Basic tier.
- It does **not** remove the need for idempotent consumers: the broker can still deliver a
  message twice (for example after a lock loss).

## 6. Idempotent handlers

Techniques Microsoft lists for idempotent functions: check before create, check before
delete, reconcile toward eventual consistency, concurrency control, duplicate detection,
freshness checks and input guards. In practice pick one of these, in order of preference:

1. **Natural idempotence.** Make the operation a set, not an increment: "set order 123 status
   to Paid" rather than "add 10 to balance".
2. **Conditional write keyed by the business ID.** Insert with a unique constraint or an
   ETag/`If-None-Match` condition; treat "already exists" as success.
3. **Processed-messages store.** Record the `MessageId` in the same transaction as the
   business change. Check-then-act without atomicity races under concurrency.

```sql
-- SQL: one transaction, unique key makes the second attempt a no-op
BEGIN TRAN;
  INSERT INTO ProcessedMessages (MessageId, ProcessedAt) VALUES (@id, SYSUTCDATETIME());
  UPDATE Orders SET Status = 'Paid' WHERE OrderId = @orderId;
COMMIT;
-- On a duplicate-key error for ProcessedMessages: roll back and complete the message.
```

Expire rows from the processed store after a period longer than the maximum redelivery and
resubmission horizon.

## 7. Claim-check for large payloads

Store the payload in Blob Storage, send only a reference.

- Publish the reference only **after** the payload write succeeds.
- Do not embed security tokens in the reference; consumers authorize to the store with their
  own identity (use the Valet Key pattern only when temporary delegated access is required).
- Align payload retention with message TTL and DLQ retention so a valid reference never
  points to deleted data. Decide who deletes payloads.
- Add a content hash if consumers must verify integrity.
- Azure-native variant: upload the blob and let the `Microsoft.Storage.BlobCreated` event
  (Event Grid system topic) act as the claim check, routed to a Service Bus queue or straight to
  a function. Filter to fully committed blobs and handle duplicate, delayed and out-of-order
  events.
- Avoid it when the payload already fits the tier limit (Service Bus Premium supports large
  messages) or when the extra retrieval hop breaks latency targets. Alternatives are
  compression or splitting.

## 8. Transactional outbox

Problem: saving business data and publishing an event are two writes; a failure in between
leaves the system inconsistent.

Solution (Microsoft's Azure Cosmos DB reference):

1. Save the business document and an event document in the **same logical partition** with a
   transactional batch (ACID within one partition; it cannot span containers or partitions).
2. A change feed processor reads new event documents and publishes them to a Service Bus
   topic. The change feed plus its lease container track progress, so no "processed" flag is
   needed.
3. Set `MessageId = event document id`, enable duplicate detection on the topic, and set
   `SessionId` to the partition key so per-entity order is preserved end to end.
4. Give event documents a TTL longer than the longest expected relay outage (Microsoft
   suggests days, for example 10 days); an event that expires before relay is lost.
5. Consumers stay idempotent: the change feed relay is at-least-once and duplicate detection
   only covers its window.

For SQL databases the same shape applies: an `Outbox` table written in the business
transaction and a relay that publishes and marks rows. Libraries such as NServiceBus and
MassTransit implement outbox for you.

## 9. Event Hubs consumers

- Use the SDK processor (`EventProcessorClient` in .NET/Java, `EventHubConsumerClient` with a
  Blob checkpoint store in Python/JavaScript) for partition ownership, load balancing and
  checkpointing.
- Checkpoint after processing, not before. Checkpointing every event is expensive;
  checkpoint every N events or T seconds and accept that a restart replays from the last
  checkpoint, so processing must be idempotent.
- Use a separate checkpoint container per consumer group, in a storage account used for
  nothing else, in the same region.
- One consumer group per independent downstream application.
- Use a partition key for per-entity order; do not send to explicit partitions.

## 10. Storage queue poison handling

Storage queues have no DLQ. Read `DequeueCount`; when it exceeds your threshold, write the
message to a `<queue>-poison` queue and delete the original. The Azure Functions queue
trigger implements this convention for you. Keep messages under 64 KB or use claim-check.

## 11. Event Grid reliability settings

- Configure retry policy and event expiration per subscription, and enable dead-lettering to
  a Blob Storage container; otherwise undeliverable events are dropped.
- Event Grid can deliver more than once, skip or delay retries, and does not order events, so
  subscribers must be idempotent and order-independent.
- Prefer the CloudEvents schema.
- Use pull delivery when consumers cannot expose a public endpoint or must run on a schedule.
