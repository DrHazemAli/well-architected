# Context mapping

A context map documents the bounded contexts in a landscape and how they relate: who depends on
whom, which model flows where, and how translation happens. It is as much a map of team
relationships as of software.

## Upstream and downstream

"Upstream" and "downstream" describe the flow of **models and influence**, not the direction of
data. Changes in an upstream context can affect downstream contexts; downstream changes do not
affect upstream. A downstream context can still send data upstream (for example, commands).

## Relationship patterns

| Pattern | Position | Meaning | Use when | Cost / risk |
|---------|----------|---------|----------|-------------|
| Partnership | Mutual | Two teams succeed or fail together; plan and integrate jointly; release interdependent features together | A new capability spans two contexts and needs fast co-evolution | High coordination; should be temporary |
| Shared Kernel | Mutual | Two teams share an explicit subset of the model (code, schema) and change it only by agreement | A small, stable concept genuinely shared (money, units, IDs) | Coupling; grows if unpoliced |
| Customer-Supplier | Upstream supplier, downstream customer | Downstream needs are part of upstream planning; contract negotiated | Upstream team is willing and able to serve downstream | Downstream depends on upstream priorities; upstream slowed by veto or change process |
| Conformist | Downstream | Downstream adopts the upstream model as-is | Upstream will not adapt, its model is good enough, translation not worth it | Upstream concepts leak into your code |
| Anticorruption Layer (ACL) | Downstream | Downstream builds a translation layer presenting upstream in its own terms | Upstream is legacy, external or messy, and downstream is core or valuable | Extra component, latency, maintenance |
| Open Host Service (OHS) | Upstream | Upstream exposes a protocol (API, events) designed for many consumers | Many consumers; avoid bespoke integrations | Upstream must version and support it |
| Published Language (PL) | Mutual | A documented shared language (schema) for exchange, often with OHS | Interchange across many contexts or organisations | Governance of the language |
| Separate Ways | None | No integration; each context solves its own problem | Integration costs more than duplication | Possible duplicated effort or data |

Additional labels useful on real maps:

- **Big ball of mud** — mark legacy areas without clear internal boundaries so nobody assumes a
  clean model; wrap them with ACLs.
- **Packaged/SaaS context** — external products are contexts with their own models; you are
  usually conformist or need an ACL.

## Choosing a pattern

```text
Is there any integration need?            no  -> Separate Ways
Do the two teams need to co-evolve now?   yes -> Partnership (time-box it)
Will upstream accommodate your needs?     yes -> Customer-Supplier (+ contract tests)
                                          no  -> Is the upstream model acceptable to you?
                                                   yes -> Conformist
                                                   no  -> Anticorruption Layer
Does upstream serve many consumers?       yes -> Open Host Service + Published Language
Do you share a tiny stable model?         yes -> Shared Kernel (keep it tiny)
```

## Anticorruption layer design

- Place it in the downstream context; it is owned by the downstream team.
- Responsibilities: translate requests and responses, map identifiers, adapt protocols, shield
  from upstream errors. No business rules or orchestration beyond translation.
- Can be a module inside the application or a separate service. As a separate service it adds a
  hop and becomes critical path: apply retry, circuit breaker, bulkhead and health monitoring.
- Validate and sanitise input at the boundary, since upstream may sit at a different trust level.
- In migrations, decide whether the ACL is permanent or retired when the legacy system goes.
- On Azure, a common shape is API Management as the façade and Azure Functions for mapping, or
  Service Bus/Event Grid/Event Hubs for asynchronous translation (see `azure-messaging-integration`).

## Drawing the map

Keep it as code next to the architecture docs. Label each edge with the pattern on each end
(U/D for upstream/downstream).

```mermaid
flowchart LR
  ERP["ERP (packaged)<br/>big ball of mud"]
  Shipping["Shipping<br/>core"]
  Drone["Drone Management<br/>core"]
  Accounts["User Accounts<br/>generic"]
  Invoicing["Invoicing<br/>supporting"]
  Tracking["Tracking<br/>supporting"]

  ERP -- "U ➜ D: ACL in Shipping" --> Shipping
  ERP -- "U ➜ D: Conformist" --> Invoicing
  Accounts -- "U ➜ D: OHS/PL" --> Shipping
  Drone -- "Partnership" --- Shipping
  Shipping -- "U ➜ D: OHS/PL (events)" --> Tracking
  Shipping -- "U ➜ D: Customer-Supplier" --> Invoicing
```

Annotate pain points (red notes or a separate list): synchronous chains, frequent breaking
changes, unclear ownership, conformist relationships that hurt a core context.

## Boundary heuristics

Use several of these together; no single one is decisive.

- **Language** — where a term changes meaning, or experts from two groups talk past each other.
- **Business capability** — what the business does, independent of how the software works today.
- **Pivotal events** — major state changes in the EventStorming timeline (order placed, shipment
  dispatched) often separate phases owned by different people.
- **Actors and departments** — different people make the decisions on each side.
- **Rate of change** — parts that change for different reasons and at different speeds.
- **Consistency needs** — things that must change atomically belong together; things that can be
  eventually consistent can be separated.
- **Data ownership** — one context is the source of truth for each piece of data.
- **Team cognitive load** — a context must be understandable and ownable by one team.

Warning signs of a wrong boundary:

- A typical business change requires coordinated releases of several contexts.
- Two contexts constantly call each other synchronously (chatty integration).
- A context needs another's internal data structures to function.
- Nobody can name the context without using "and" or "manager".

## Reviewing an existing landscape

1. List current systems and teams; draw today's integrations, not the intended ones.
2. Label each relationship with the pattern it actually is (often conformist by accident).
3. Mark core contexts that are downstream conformists of legacy or vendor systems: candidates
   for an ACL.
4. Mark upstream contexts with many bespoke integrations: candidates for OHS + PL.
5. Prioritise changes by business value of the affected core domain.
