---
title: Aggregates, Invariants and Transaction Boundaries
folder: 05-domain-driven-design
order: 2
sources_verified: 2026-12-14
---

# Aggregates, Invariants and Transaction Boundaries

An aggregate is the smallest unit that must stay consistent in one transaction: it defines what is inside the atomic boundary and what must be coordinated afterwards.

> **The principle I use here.** An aggregate is the unit that must stay consistent under failure. Size it by the invariant, not by the diagram. See [Safe state and failure containment](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/01-safe-state-and-failure-containment.md).

## The definition that decides design

An aggregate is a cluster of domain objects treated as one unit for data change, with one root entity that outside code refers to. The root enforces the invariants that must hold at all times. Everything outside the aggregate is referenced by identifier, not by object graph.

Three rules do most of the work:

1. **Reference other aggregates by id.** Object references across aggregates invite loading half the database to validate one rule.
2. **One aggregate per transaction.** Modify one aggregate per command by default; coordinating two means either a larger aggregate or a saga.
3. **Keep aggregates small.** Large aggregates serialise writes, increase lock contention, and force every change through one root.

Vernon's Effective Aggregate Design paper makes the point directly: the aggregate boundary is a transaction decision, and it should be as small as the invariants allow. The two books listed under further reading cover the same ground at length.

## Deriving the boundary from invariants

Take a concrete rule: "an invoice's line total and invoice total must always agree." That invariant is inside one aggregate, so `Invoice` is the aggregate root and its lines live inside it. Now take: "a customer's credit limit must cover all open invoices." That rule spans many invoices, so it cannot be enforced inside a single invoice aggregate by loading all of them. Options, in order of preference:

1. **Make it a policy, not an invariant.** Check the credit limit when creating the invoice, inside a domain service, and accept that a later concurrent invoice may briefly exceed the limit. Record the check as an event.
2. **Reserve against a counter aggregate.** Keep an `CreditAccount` aggregate with reserved and consumed amounts, updated in the same transaction as invoice creation, and reconcile the counter against invoices in a scheduled check.
3. **Enlarge the aggregate** to include all invoices. This works only when the set is naturally small and bounded; for a customer with thousands of invoices it is a performance and contention defect.

Option 2 is the same shape used for stock reservation and for ledger balances, and it is why [../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md](../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md) exists: any derived counter eventually needs a reconciliation path.

## Concurrency

An aggregate needs a concurrency guard when two commands can act on it at once. Two documented approaches:

- **Optimistic concurrency** with a version column: read the aggregate, apply the change, write with `where version = @expected`. A zero-row update means a conflict, and the caller retries or reports.
- **Pessimistic locking** for short, high-contention operations where retry is expensive.

Publish the version in your API as an ETag or equivalent so clients can participate in the same discipline. Silent last-write-wins is how lost updates become customer complaints.

## Repositories and persistence

One repository per aggregate root, with methods expressed in domain terms (`GetOpenInvoicesFor`, `Add`, `NextNumber`), not per table. The repository returns whole aggregates; if loading an aggregate requires three joins and a network call, the boundary is probably wrong or the read model should be used instead, which is what [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md) is for.

## Smells

- An aggregate with 40 child collections.
- A "domain service" that loads five aggregates and saves them in one transaction. That is a larger aggregate hiding in a service.
- Lazy loading across aggregate boundaries, which makes the transaction boundary invisible.
- Public setters on the root's collections, which let outside code break invariants without going through a method.

## Sources

- *Domain-Driven Design*, Eric Evans, 2003. Book: aggregate, invariants, repositories.
- *Implementing Domain-Driven Design*, Vaughn Vernon, 2013. Book: aggregate design rules, small aggregates, eventual consistency between aggregates.
- [Effective Aggregate Design](https://www.dddcommunity.org/wp-content/uploads/files/pdf_articles/Vernon_2011_1.pdf), Vaughn Vernon, 2011, read 2026-12-14. Supports: the aggregate as a consistency boundary, keeping aggregates small, and the trade between protecting invariants and avoiding contention.
- [Domain Driven Design](https://martinfowler.com/bliki/DomainDrivenDesign.html), Martin Fowler. Supports: tactical patterns in context.
- [Microservice DDD and CQRS guidance](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/), Microsoft Learn. Supports: aggregate and repository practice in .NET.

## Related

- [01-ubiquitous-language-and-bounded-contexts.md](01-ubiquitous-language-and-bounded-contexts.md)
- [04-domain-events-and-event-storming.md](04-domain-events-and-event-storming.md)
- [../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md](../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md)

## Related skills

- [`tactical-domain-modeling`](../../skills/software-design/tactical-domain-modeling/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
- [`data-design`](../../skills/software-design/data-design/SKILL.md)
- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
