---
title: Domain-Driven Design
folder: 05-domain-driven-design
order: 5
audience: [architect, engineer, domain expert]
sources_verified: 2026-12-14
---

# 05 - Domain-Driven Design

DDD puts the business model at the centre of the design, and its most durable contribution to architecture is the bounded context: the explicit statement that one word means one thing only inside one boundary.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-ubiquitous-language-and-bounded-contexts.md](01-ubiquitous-language-and-bounded-contexts.md) | Why does "customer" mean three things, and how do you draw the line? |
| [02-aggregates-invariants-and-consistency.md](02-aggregates-invariants-and-consistency.md) | What is the transaction boundary, and how big should an aggregate be? |
| [03-context-mapping-and-integration-contracts.md](03-context-mapping-and-integration-contracts.md) | How do two contexts talk without merging? |
| [04-domain-events-and-event-storming.md](04-domain-events-and-event-storming.md) | How do you find the boundaries with the business in the room? |

Diagram: [assets/context-map.svg](assets/context-map.svg) shows a context map with an anti-corruption layer and a shared kernel.

## What DDD is not

It is not an entity-per-table mapping, and it is not a folder called `Domain` containing classes with properties and no behaviour. The strategic half (contexts, language, mapping) is what changes architectures. The tactical half (entities, value objects, aggregates, repositories) is useful inside a context that has already earned its boundary.

## Related folders

- The architectural container for a context: [../03-clean-architecture/](../03-clean-architecture/00-index.md)
- Where contexts become modules: [../06-modular-monolith-blueprint/](../06-modular-monolith-blueprint/00-index.md)
- Events between contexts: [../09-event-driven-messaging/](../09-event-driven-messaging/00-index.md)

## Related skills

- [`strategic-ddd`](../../skills/enterprise-architecture/strategic-ddd/SKILL.md)
- [`tactical-domain-modeling`](../../skills/software-design/tactical-domain-modeling/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
