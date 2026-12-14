---
title: Hexagonal Architecture: Ports and Adapters
folder: 03-clean-architecture
order: 2
sources_verified: 2026-12-14
---

# Hexagonal Architecture: Ports and Adapters

Put the application at the centre, let it expose and consume interfaces (ports), and let every technology attach as a replaceable adapter, so the same core runs under HTTP, a queue, a CLI or a test.

> **The principle I use here.** The port is the contract and the adapter is replaceable. Draw the line where the outside world begins. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## The idea in Cockburn's terms

Alistair Cockburn's hexagonal architecture (also called ports and adapters) was introduced to solve a specific problem. Cockburn's own page did not render for automated reading on 2026-12-14, so the description below follows Martin's published account of the pattern and the port and adapter vocabulary that both use: business logic entangled with UI and database code becomes impossible to test or replace. The solution is to treat the application as a hexagon with an inside and an outside, where the inside defines ports and the outside supplies adapters.

- **Primary (driving) ports** are the ways the outside asks the application to do something: an HTTP handler, a message consumer, a scheduled job, a CLI command.
- **Secondary (driven) ports** are the ways the application asks the outside for something: repositories, gateways, clocks, event publishers.
- **Adapters** implement or call those ports and hold all technology-specific code.

The number six is decoration. What matters is that every dependency crosses the boundary through a port, in both directions.

## What it buys, concretely

Martin's description of the same pattern names the outcome directly: a system that is independent of the user interface, independent of the database, independent of external agencies, and highly testable. Those four are the practical claims this section unpacks.

1. **Testability without infrastructure.** The core is exercised with in-memory adapters. A use case test that needs a database is a signal that a port is missing.
2. **Replaceable technology.** Swapping a payment provider or adding a second event transport becomes an adapter task rather than a rewrite.
3. **Parallel work.** A team can build the core against a documented port while another team writes the adapter.
4. **Honest boundaries.** Technology decisions become visible in one directory, which makes them reviewable.

## A minimal shape

```
application/
  ports/in/CheckoutCommand.port        # what the outside may ask
  ports/out/PaymentGateway.port        # what the core needs
  CheckoutService                      # implements the in-port, uses out-ports
adapters/
  in/http/CheckoutController
  in/messaging/PaymentCallbackListener
  out/stripe/StripePaymentAdapter
  out/postgres/OrderRepositoryAdapter
  out/system/SystemClockAdapter
```

Each adapter is thin: translate, call, translate back. If an adapter contains a business decision, the decision belongs in the core.

## Where it overlaps with clean architecture

Clean architecture, hexagonal architecture, onion architecture and the "functional core, imperative shell" pattern are the same insight from four directions: keep decision logic free of delivery and storage detail. Use whichever vocabulary your team already speaks. The differences are mostly about how many layers you name and whether the port lives on the application or the domain.

## Failure modes

- **Port inflation.** An interface per class with one implementation. Ports belong at technology boundaries and at points that genuinely vary.
- **Leaky adapters.** An adapter that returns a framework type, so the core now depends on the framework after all.
- **Anaemic core.** All logic ends up in adapters because they are where the framework makes it easy. The core then exists only to pass data through, and the boundary earns nothing.
- **Ports that mirror the database.** A repository port with one method per SQL statement couples the core to query shape. Model the port around the use case's need, not the table.

## When it is not worth it

A short-lived internal tool, a reporting script, or a system whose entire value is a thin wrapper over one vendor API does not need this structure. The pattern pays when the core logic is complex, long-lived, or has more than one delivery channel, which is the same test as any abstraction: does it vary, and will it be replaced or tested independently?

## Sources

- [Hexagonal Architecture (Ports and Adapters)](https://alistair.cockburn.us/hexagonal-architecture/), Alistair Cockburn. Supports: the pattern's definition, primary and secondary ports, adapters. The page did not render for automated reading on 2026-12-14; the outcome claims are also supported by Martin's description below.
- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: relationship to the clean architecture rings.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and explicit dependencies.
## Related

- [01-the-dependency-rule-and-layers.md](01-the-dependency-rule-and-layers.md)
- [03-use-cases-and-application-boundaries.md](03-use-cases-and-application-boundaries.md)
- [../04-dependency-injection/03-composition-root-and-wiring.md](../04-dependency-injection/03-composition-root-and-wiring.md)

## Related skills

- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`request-pipeline-middleware`](../../skills/software-design/request-pipeline-middleware/SKILL.md)
