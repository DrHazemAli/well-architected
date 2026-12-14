---
title: Domain Events and Event Storming
folder: 05-domain-driven-design
order: 4
sources_verified: 2026-12-14
---

# Domain Events and Event Storming

A domain event records something the business cares about that has already happened; event storming is the workshop technique that finds the events, the commands and the boundaries in one pass with the people who know the rules.

> **The principle I use here.** An event is a fact that may arrive twice and out of order. The consumer has to survive both. See [Idempotency and ambiguous outcomes](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/02-idempotency-and-ambiguous-outcomes.md). The representation and authority problems are set out in [The hidden boundaries of modern AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-boundaries-of-modern-ai/4522995).

## What a domain event is

A domain event is a past-tense fact inside the domain: `OrderPlaced`, `PaymentCaptured`, `InvoiceIssued`. The three properties below are the working definition this handbook uses, not a quotation from a single source: they distinguish an event from a log line.

- It is named in the ubiquitous language and owned by the context that produced it.
- It carries the identifiers and data a consumer needs to act without calling back, plus an id and a timestamp.
- It is immutable. A correction is a new event, not an edit.

Inside an aggregate, the event is raised by the root when a state change succeeds, collected in a list, and dispatched after the transaction commits. Dispatching before commit is a classic defect: consumers react to something that then rolls back. The reliable mechanism for dispatching after commit is the transactional outbox in [../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md).

## Internal and external events are different artifacts

| | Domain event (internal) | Integration event (external) |
|---|---|---|
| Audience | Same context, same transaction boundary | Other contexts, other teams, possibly other organizations |
| Shape | Rich, domain objects allowed | Flat, versioned, explicit schema |
| Stability | Refactor freely | Compatibility policy required |
| Delivery | In-process, after commit | Broker or API, at-least-once |

Publishing your internal domain event as the external contract is a common and expensive mistake: the first internal refactor breaks every consumer.

## Event storming, in three levels

Alberto Brandolini's event storming is described on its own site as a flexible workshop format for collaborative exploration of complex business domains. The sequence below is the practitioner structure that grew around it, not a fixed agenda the site prescribes:

1. **Big picture.** Everyone writes domain events in past tense across a timeline. No structure, no arguments. The wall fills with what happens.
2. **Process modelling.** Add commands (what triggers each event), actors (who issues the command), policies (when X then Y), and read models (what people look at). Disagreements surface here, which is the point.
3. **Design level.** Group events into aggregates, name the bounded contexts, and mark the hotspots: rules nobody can state, terms used differently by two teams, and steps that need an external system.

The outputs map directly onto this handbook: contexts become modules ([../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md](../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md)), policies become event handlers or sagas, and read models become the projections in [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md).

## Running the workshop so it produces decisions

- Invite the people who know the rules, not only the people who know the system. A workshop of engineers produces a system diagram, not a domain model.
- One wall, one timeline, and timeboxes: 45 minutes for big picture, 90 for process modelling.
- Write the vocabulary down as you go. The glossary is the durable output, per [01-ubiquitous-language-and-bounded-contexts.md](01-ubiquitous-language-and-bounded-contexts.md).
- Photograph the wall and transcribe it the same day. The value decays within a week.
- End with a decision list: which contexts, which events are external, which hotspots need a follow-up with a named owner.

## Smells in the event model

- Events named after database changes (`OrderRowUpdated`) rather than business facts.
- Events that carry no identifiers, forcing consumers to query back.
- One event type per CRUD operation, which is a table feed wearing domain vocabulary.
- Policies implemented as hidden side effects inside an aggregate instead of explicit handlers.

## Sources

- *Domain-Driven Design*, Eric Evans, 2003. Book: domain events and their role in the model.
- [Domain Driven Design](https://martinfowler.com/bliki/DomainDrivenDesign.html) and [Domain Event](https://martinfowler.com/eaaDev/DomainEvent.html), Martin Fowler. Supports: definition and capture patterns.
- [EventStorming](https://www.eventstorming.com/), Alberto Brandolini. Supports: the three levels and workshop mechanics.
- [Microservice DDD and CQRS guidance](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/), Microsoft Learn. Supports: domain events versus integration events.

## Related

- [02-aggregates-invariants-and-consistency.md](02-aggregates-invariants-and-consistency.md)
- [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md)
- [../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md](../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md)

## Related skills

- [`strategic-ddd`](../../skills/enterprise-architecture/strategic-ddd/SKILL.md)
- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`tactical-domain-modeling`](../../skills/software-design/tactical-domain-modeling/SKILL.md)
- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
