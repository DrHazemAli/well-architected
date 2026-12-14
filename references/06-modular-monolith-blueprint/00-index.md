---
title: Modular Monolith Blueprint
folder: 06-modular-monolith-blueprint
order: 6
audience: [architect, engineer, tech lead]
sources_verified: 2026-12-14
---

# 06 - Modular Monolith Blueprint

One deployable, several modules with hard boundaries: the operational simplicity of a monolith with most of the design discipline of services, and a documented path to extract later.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-why-modular-monolith-first.md](01-why-modular-monolith-first.md) | Why start with one deployable when services are the end state? |
| [02-module-anatomy-and-blueprint.md](02-module-anatomy-and-blueprint.md) | What exactly is a module, and what may cross its boundary? |
| [03-enforcing-module-boundaries.md](03-enforcing-module-boundaries.md) | How do you keep the boundary real when the schema is shared? |
| [04-extraction-path-to-services.md](04-extraction-path-to-services.md) | When and how do you pull a module out into its own service? |

Diagram: [assets/module-boundary.svg](assets/module-boundary.svg) shows two modules, their private schemas, one published contract and one integration event.

## The blueprint in one page

```
/src
  /Billing                 module
    /Api                   published contracts only
    /Domain
    /Application
    /Infrastructure
    /Persistence           owns schema "billing"
  /Fulfilment              module
    /Api
    /Domain
    ...
  /Host                    composition root, one deployable
```

A module owns its data, exposes a narrow contract, and communicates with other modules through that contract or through events. Nothing else crosses.

## Related folders

- The boundary vocabulary: [../05-domain-driven-design/01-ubiquitous-language-and-bounded-contexts.md](../05-domain-driven-design/01-ubiquitous-language-and-bounded-contexts.md)
- The layer discipline inside a module: [../03-clean-architecture/](../03-clean-architecture/00-index.md)
- Wiring modules at startup: [../04-dependency-injection/03-composition-root-and-wiring.md](../04-dependency-injection/03-composition-root-and-wiring.md)

## Related skills

- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
- [`legacy-modernization`](../../skills/enterprise-architecture/legacy-modernization/SKILL.md)
