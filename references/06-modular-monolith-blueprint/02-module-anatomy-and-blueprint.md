---
title: Module Anatomy and Blueprint
folder: 06-modular-monolith-blueprint
order: 2
sources_verified: 2026-12-14
---

# Module Anatomy and Blueprint

A module is a bounded context with its own data, its own internal model, a narrow published contract, and no other way in or out.

> **The principle I use here.** A module's public surface is its contract; everything else is private. The compiler should be able to prove it. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The four parts of a module

1. **Published contract.** The types other modules may use: commands, queries, DTOs and events. Small, versioned, documented. Everything else in the module is internal.
2. **Internal model.** Domain entities, value objects, invariants, application handlers. Free to change as long as the contract holds.
3. **Owned persistence.** Tables, schema or collections that belong to this module and to no other. Nobody outside writes them, and nobody outside joins them.
4. **Integration surface.** How the module reacts and notifies: inbound handlers for other modules' events or calls, outbound domain events published to the rest of the system.

## A layout that enforces itself

```
Billing/
  Api/                     public: IBillingApi, PlaceInvoice, InvoiceSummary
  Domain/                  Invoice, Money, InvoiceNumber, invariants
  Application/             handlers, ports
  Infrastructure/          adapters, ORM mappings
  Persistence/             migrations, schema "billing"
  BillingModule.cs         AddBilling(IServiceCollection)
```

Two conventions carry the weight in this layout, and they are this handbook's recommendation rather than a documented standard: keep everything outside `Api` at `internal` visibility, and use `InternalsVisibleTo` to give test assemblies access, which Microsoft documents as granting a friend assembly access to `internal` types; and register the module through a single extension method so the host stays ignorant of module internals.

## Communication between modules

Three documented options, in order of preference:

| Mechanism | When | Cost |
|---|---|---|
| In-process call through the published interface | Caller needs an answer now | Runtime coupling: callee's latency is caller's latency |
| Domain event published in-process, handled after commit | Caller does not need an answer | Eventual consistency inside one process |
| Outbox to a broker | Crosses a process boundary, or must survive a crash | Delivery machinery, deduplication |

The transactional outbox is worth using even inside a single deployable once the side effect must survive a crash or reach an external system, per [../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md).

Avoid: a module calling another module's repository, reading its tables, or resolving its internal services from the container. All three are the boundary dissolving. Which of these to allow at a given seam is design judgement; the sources above describe module structure and component boundaries, not this specific prohibition.

## Data ownership in one database

A single database server is fine. A single shared schema is not. Give each module its own schema (or its own database) and grant permissions per module:

```sql
CREATE SCHEMA billing;
GRANT USAGE ON SCHEMA billing TO app_billing;
-- no grants to other modules
```

This gives you three things a shared schema cannot: a mechanical boundary, a migration path to a separate database, and a review signal when someone asks for a cross-schema grant.

## The shared kernel, kept minimal

Some things genuinely belong to everyone: identifiers, money and currency types, a clock abstraction, result types. Keep them in a `SharedKernel` that is versioned, reviewed by all module owners, and deliberately tiny. The test: if a type in the shared kernel changes often, it is not shared, it is contested. Fowler's bounded context discussion covers the shared-kernel trade directly.

## Blueprint checklist

- Every module has a named owner and a one-paragraph responsibility.
- Every module's public surface is a folder, and the compiler enforces the rest.
- Every module owns its schema and its migrations.
- Cross-module reads go through a contract, never a join.
- Events are published after commit, with an id and a version.
- The shared kernel has fewer than a dozen types.

## Sources

- [Modular monolith primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer), Kamil Grzybek. Supports: module structure, internal/public surface, module registration.
- [Deconstructing the Monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity), Shopify Engineering. Supports: component boundaries inside one deployable.
- [Bounded Context](https://martinfowler.com/bliki/BoundedContext.html), Martin Fowler. Supports: shared kernel and boundary reasoning.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and explicit boundaries.
- [Database per service](https://microservices.io/patterns/data/database-per-service.html), microservices.io. Supports: data ownership as a boundary.

## Related

- [03-enforcing-module-boundaries.md](03-enforcing-module-boundaries.md)
- [../03-clean-architecture/01-the-dependency-rule-and-layers.md](../03-clean-architecture/01-the-dependency-rule-and-layers.md)
- [../05-domain-driven-design/03-context-mapping-and-integration-contracts.md](../05-domain-driven-design/03-context-mapping-and-integration-contracts.md)

## Related skills

- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
- [`tactical-domain-modeling`](../../skills/software-design/tactical-domain-modeling/SKILL.md)
