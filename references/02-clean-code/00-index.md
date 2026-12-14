---
title: Clean Code and Engineering Craft
folder: 02-clean-code
order: 2
audience: [engineer, reviewer, tech lead]
sources_verified: 2026-12-14
---

# 02 - Clean Code and Engineering Craft

Readable code is a maintenance decision made at the keyboard, and every documented practice here exists to keep change cheap after the author has moved on.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-naming-functions-and-readability.md](01-naming-functions-and-readability.md) | What makes code readable to someone who did not write it? |
| [02-solid-and-design-principles.md](02-solid-and-design-principles.md) | Which design principles are load-bearing, and where do they mislead? |
| [03-refactoring-and-legacy-safety.md](03-refactoring-and-legacy-safety.md) | How do you change code you are afraid of? |
| [04-testing-strategy-and-test-design.md](04-testing-strategy-and-test-design.md) | Which tests buy confidence per unit of maintenance cost? |
| [05-engineering-workflow-and-delivery-hygiene.md](05-engineering-workflow-and-delivery-hygiene.md) | Review, branching, contracts and the metrics that show whether any of it works |

Diagram: [assets/craft-feedback-loop.svg](assets/craft-feedback-loop.svg) maps the practices to the feedback loop each one shortens.

## Why this folder sits first after the frameworks

The pillars in [../01-well-architected-foundations/](../01-well-architected-foundations/00-index.md) include maintainability in spirit but never tell you what to type. Craft is where architecture either stays true or rots: a clean architecture with unreadable code inside the boundary is a boundary with nothing worth protecting.

## Reading order

If you are new to the codebase, read 01 and 04. If you are reviewing a design, read 02. If you are inheriting an undocumented system, read 03 first.

## Related folders

- Boundaries that craft lives inside: [../03-clean-architecture/](../03-clean-architecture/00-index.md)
- Dependency discipline in code: [../04-dependency-injection/](../04-dependency-injection/00-index.md)
- Operational evidence that the craft worked: [../13-reliability-and-observability/](../13-reliability-and-observability/00-index.md)

## Related skills

- [`code-quality`](../../skills/software-engineering/code-quality/SKILL.md)
- [`testing-strategies`](../../skills/software-engineering/testing-strategies/SKILL.md)
- [`commit-standards`](../../skills/software-engineering/commit-standards/SKILL.md)
