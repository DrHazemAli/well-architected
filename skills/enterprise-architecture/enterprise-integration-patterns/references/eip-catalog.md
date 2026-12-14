# EIP catalogue for practitioners

The classic patterns from *Enterprise Integration Patterns*, grouped as on
enterpriseintegrationpatterns.com, with when to reach for each. Names are a shared vocabulary:
use them in diagrams and ADRs so reviewers know exactly what you mean.

## Integration styles

| Style | Use when | Watch out for |
|-------|----------|---------------|
| File transfer | Batch partners, mainframes, regulatory exchanges | Latency, partial files, no per-record acknowledgement |
| Shared database | Never across ownership boundaries | Hidden coupling; schema changes break other teams |
| Remote procedure invocation (APIs) | Caller needs an immediate answer | Temporal coupling; cascading failures |
| Messaging | Work can complete later; decoupling and load levelling | Eventual consistency; duplicates; ordering |

## Message construction

| Pattern | Use it for |
|---------|-----------|
| Command Message | Ask one receiver to perform an action (`ReserveStock`). |
| Event Message | Announce a fact (`StockReserved`). |
| Document Message | Transfer a data structure with no implied action (a product catalogue snapshot). |
| Request-Reply + Return Address | Asynchronous request with a reply on a channel named in the request. |
| Correlation Identifier | Match replies and follow-up messages to the original request. |
| Message Sequence | Split a large logical message into ordered parts. |
| Message Expiration | Drop messages whose value expires (price quotes, notifications). |
| Format Indicator | Carry a version or schema identifier in the message. |

## Channels

| Pattern | Use it for |
|---------|-----------|
| Point-to-Point Channel | One consumer processes each message (a queue). |
| Publish-Subscribe Channel | Every subscriber gets a copy (a topic). |
| Datatype Channel | One message type per channel to simplify consumers. |
| Invalid Message Channel | Messages that cannot be parsed or validated. |
| Dead Letter Channel | Messages that cannot be delivered or processed after retries. |
| Guaranteed Delivery | Persist messages so broker restarts do not lose them. |
| Channel Adapter | Connect an application that does not speak messaging to a channel. |
| Messaging Bridge | Connect two messaging systems (for example on-premises broker to cloud broker). |
| Message Bus | A shared set of channels, formats and conventions across many applications. |

## Routing

| Pattern | Use it for |
|---------|-----------|
| Pipes and Filters | Compose processing as independent steps connected by channels. |
| Content-Based Router | Route by message content (country, product type). |
| Message Filter | Drop messages a consumer does not want. |
| Dynamic Router | Route by rules that change at runtime. |
| Recipient List | Send to a computed list of recipients. |
| Splitter / Aggregator | Split a composite message; recombine related messages (needs a completion rule and timeout). |
| Resequencer | Restore order of out-of-order messages (needs a buffer and gap timeout). |
| Scatter-Gather | Broadcast a request and aggregate replies (quotes from several suppliers). |
| Routing Slip | Attach the processing route to the message. |
| Process Manager | Central component that tracks state and decides the next step (orchestrated saga). |
| Message Broker | Central routing hub that decouples senders from receivers. |

## Transformation

| Pattern | Use it for |
|---------|-----------|
| Message Translator | Convert between formats at a boundary. |
| Envelope Wrapper | Add or remove transport headers, encryption or routing data. |
| Content Enricher | Add data the receiver needs (look up customer details). |
| Content Filter | Remove data the receiver must not see or does not need (PII minimisation). |
| Claim Check | Store a large payload elsewhere; send a reference. |
| Normalizer | Convert many incoming formats to one internal format. |
| Canonical Data Model | Shared format between many applications; keep it small and owned. |

## Endpoints

| Pattern | Use it for |
|---------|-----------|
| Messaging Gateway | Hide messaging APIs behind a domain-specific interface. |
| Messaging Mapper | Map between domain objects and messages. |
| Transactional Client | Make receive/send part of a transaction with the business work. |
| Polling Consumer / Event-Driven Consumer | Pull on a schedule vs be called when a message arrives. |
| Competing Consumers | Scale out processing of one queue. |
| Message Dispatcher | Distribute messages to performers inside one consumer. |
| Selective Consumer | Consume only messages matching criteria. |
| Durable Subscriber | Keep messages for a subscriber while it is offline. |
| Idempotent Receiver | Process duplicates safely. |
| Service Activator | Invoke a service operation from a message. |

## System management

| Pattern | Use it for |
|---------|-----------|
| Control Bus | Manage and configure the integration system through messages. |
| Detour | Route messages through extra steps (validation, debugging) when switched on. |
| Wire Tap | Copy messages to a secondary channel for inspection or audit. |
| Message History | Record the components a message passed through. |
| Message Store | Keep copies of messages for reporting and replay. |
| Smart Proxy | Track request-reply through a proxy that rewrites return addresses. |
| Test Message | Inject synthetic messages to verify a path end to end. |
| Channel Purger | Remove stale messages from a channel (tests, recovery). |

## Events: notification vs state transfer

Martin Fowler distinguishes several things people mean by "event-driven":

| Style | What the event carries | Strengths | Costs |
|-------|------------------------|-----------|-------|
| Event notification | That something changed, plus an identifier | Low coupling; simple to add | Logical flow is implicit and hard to follow; consumers may call back and re-couple |
| Event-carried state transfer | The changed state consumers need | Consumers keep working when the source is down; lower latency; less load on source | Data duplicated in many places; consumers maintain state; stale copies |
| Event sourcing | Every state change, as the system of record | Full audit; rebuild past state | Schema evolution and replay complexity; see `architecture-patterns` |
| CQRS | Separate read and write models (events optional) | Fits complex domains and read-heavy loads | Extra complexity; often misused |

Guidance:

- Start with notification for low-volume, loosely related consumers.
- Use state transfer when consumers must be autonomous or the source cannot take the query load.
- Do not send a command disguised as an event; if you need exactly one specific action, send a
  command to a queue.

## API-led layering

A common way to organise synchronous integration across many systems (popularised by MuleSoft
as "API-led connectivity"):

| Layer | Purpose | Owned by |
|-------|---------|----------|
| System APIs | Expose a back-end system (ERP, CRM, database) in a stable, safe way; hide its quirks | The system's owning team |
| Process APIs | Combine and orchestrate system APIs into reusable business capabilities (customer 360, order fulfilment) | Domain teams |
| Experience APIs | Shape data for a specific channel (mobile app, partner portal) | Channel teams; often a Backends for Frontends |

Apply it with care:

- Do not create layers for their own sake; a process API that only proxies one system API adds a
  hop without value.
- Pair it with events: APIs for queries and commands, events for facts other domains react to.
- On Azure, API Management typically publishes the APIs; Logic Apps or Functions implement
  process orchestration; Service Bus and Event Grid carry messages and events
  (`azure-messaging-integration`).

## Azure service mapping (from Azure Architecture Center)

| Need | Azure service |
|------|---------------|
| Commands, ordered processing, transactions, duplicate detection | Service Bus queues; topics/subscriptions for fan-out |
| Discrete events, reactive routing, Azure resource events | Event Grid |
| High-volume event streams, replay, Kafka-compatible endpoint | Event Hubs |
| Publish and secure APIs, gateway | API Management |
| Workflow orchestration with connectors | Logic Apps |
| Event-driven code | Azure Functions |
| Data movement and transformation | Data Factory |
