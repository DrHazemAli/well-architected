---
title: Use Cases and the Application Boundary
folder: 03-clean-architecture
order: 3
sources_verified: 2026-12-14
---

# Use Cases and the Application Boundary

A use case is one actor goal, executed in one transaction, expressed in domain language, with authorization checked inside it and delivery detail left outside it.

> **The principle I use here.** A use case is a state transition with an invariant. If you cannot name both, the boundary is still unclear. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## What belongs in a use case

| Belongs | Does not belong |
|---|---|
| Authorization decision for this operation | Reading the user from a header or cookie |
| Orchestration across domain objects | SQL, ORM queries, table shapes |
| Transaction boundary and unit of work | HTTP status codes, JSON shapes |
| Idempotency check for a retried command | Framework attributes and filters |
| Emitting the resulting domain event | Publishing to a specific broker client |
| Compensating action for a partial failure | Retry loops around a network call |

If a use case cannot be described without naming a framework type, the boundary is already leaking.

## The shape that keeps tests fast

```csharp
public sealed class PlaceOrderHandler : IPlaceOrder
{
    private readonly IOrderRepository _orders;
    private readonly IInventory _inventory;
    private readonly IClock _clock;
    private readonly IUnitOfWork _uow;

    public async Task<OrderId> Handle(PlaceOrderCommand command, CancellationToken ct)
    {
        var order = Order.Place(command.CustomerId, command.Lines, _clock.UtcNow);
        await _inventory.Reserve(order.Lines, ct);
        await _orders.Add(order, ct);
        await _uow.Commit(ct);
        return order.Id;
    }
}
```

Four injected ports, one transaction, no framework. The HTTP controller that calls it is a translator of about ten lines.

## Commands, queries and the reason to split them

A command changes state and returns an identifier or nothing. A query returns data and changes nothing. Splitting them at the boundary is the precondition for [../08-cqrs-read-models/01-cqrs-fundamentals.md](../08-cqrs-read-models/01-cqrs-fundamentals.md), and even without separate read models it keeps handlers honest: a handler that both writes and returns a projection is doing two jobs with different consistency needs.

## Where validation lives

Three kinds of validation, three homes:

1. **Shape validation** (types, required fields, lengths, formats) at the adapter, before the use case. Reject malformed input cheaply.
2. **Invariants** (an order cannot have zero lines, a balance cannot go negative) in the domain, always, because they must hold regardless of entry point.
3. **Authorization** inside the use case, next to the operation it guards. Authorization at the controller is a suggestion; authorization in the handler is a control, and the same handler is then safe to call from a queue or a job.

Skipping the third is how internal endpoints and message consumers become privilege escalation paths. See [../12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md](../12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md).

## Transactions and the boundary

One use case, one transaction, is the default. When a use case must also publish an event or call a remote service, the transaction cannot cover both. Two documented options:

- **Transactional outbox**: write the event to the same database transaction and let a relay publish it ([../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md)).
- **Saga with compensation**: accept eventual consistency and define the compensating action for each step ([../10-count-reconciliation/04-sagas-compensation-and-money-safety.md](../10-count-reconciliation/04-sagas-compensation-and-money-safety.md)).

Choosing neither and hoping the two writes both succeed is the most common source of reconciliation drift in production.

## Screaming architecture

Martin's "screaming architecture" argument, from his 2011 post of that name, is that a directory tree should announce the business domain, not the framework, the way a building's plans announce what the building is for. If the top level says `Controllers`, `Models`, `Views`, the architecture is a delivery mechanism. If it says `Billing`, `Onboarding`, `Settlement`, the structure tells a new engineer what the product does. This is the same criterion used to judge module naming in [../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md](../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md).

## Review questions

- Can this handler be unit tested with fakes and no container?
- Is the transaction boundary explicit, and does anything outside it need to be consistent with it?
- Is authorization checked here, or assumed from the caller?
- If this command is delivered twice, what happens?

## Sources

- *Clean Architecture: A Craftsman's Guide to Software Structure and Design*, Robert C. Martin, Prentice Hall, 2017. Book: use case layer, screaming architecture.
- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: the principle stated as gathering what changes for the same reasons and separating what changes for differe....
- [Screaming Architecture](https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html), Robert C. Martin, 30 September 2011. Supports: the domain-first directory argument, read directly.
- [Hexagonal Architecture](https://alistair.cockburn.us/hexagonal-architecture/), Alistair Cockburn. Supports: driving ports as use case entry points.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: transactional outbox neighbours, compensating transaction.
## Related

- [02-hexagonal-ports-and-adapters.md](02-hexagonal-ports-and-adapters.md)
- [../08-cqrs-read-models/01-cqrs-fundamentals.md](../08-cqrs-read-models/01-cqrs-fundamentals.md)
- [../12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md](../12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md)

## Related skills

- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`error-handling-design`](../../skills/software-design/error-handling-design/SKILL.md)
- [`request-pipeline-middleware`](../../skills/software-design/request-pipeline-middleware/SKILL.md)
- [`tactical-domain-modeling`](../../skills/software-design/tactical-domain-modeling/SKILL.md)
