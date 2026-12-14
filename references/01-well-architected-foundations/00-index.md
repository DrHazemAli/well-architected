---
title: Well-Architected Foundations
folder: 01-well-architected-foundations
order: 1
audience: [architect, engineer, reviewer]
sources_verified: 2026-12-14
---

# 01 - Well-Architected Foundations

The vocabulary the rest of this handbook assumes: the published pillars, the quality attributes behind them, the styles you choose between, and the review machinery that keeps a design honest.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-the-well-architected-pillars.md](01-the-well-architected-pillars.md) | What do the AWS, Azure and Google frameworks actually say, and how do they map? |
| [02-quality-attributes-and-tradeoffs.md](02-quality-attributes-and-tradeoffs.md) | Which non-functional property are you buying, and what does it cost? |
| [03-architecture-styles-and-selection.md](03-architecture-styles-and-selection.md) | Monolith, modular monolith, services, events: what decides it? |
| [04-architecture-reviews-scorecards-and-adrs.md](04-architecture-reviews-scorecards-and-adrs.md) | How do you review a design and record the decision so it survives staff turnover? |

Diagram: [assets/pillars-to-decisions.svg](assets/pillars-to-decisions.svg) shows how the three published frameworks feed one decision record.

## How to use this folder

Read 01 for the shared vocabulary, then 02 whenever a requirement is stated as an "-ility" with no number attached. Use 03 as a selection table before any greenfield design review, and 04 to run the review itself.

## What a reader should be able to do after this folder

1. Name the pillars of the three major published frameworks and say where they disagree.
2. Turn a vague quality goal into a measurable target and a named tactic.
3. Defend a style choice with team, data and deployment evidence rather than fashion.
4. Produce a review record another architect can audit a year later.

## Related folders

- Cost and sustainability decisions feed [../11-saas-architecture/](../11-saas-architecture/00-index.md).
- The reliability and security pillars are expanded in [../13-reliability-and-observability/](../13-reliability-and-observability/00-index.md) and [../12-security-and-zero-trust/](../12-security-and-zero-trust/00-index.md).
- Style selection lands in practice in [../06-modular-monolith-blueprint/](../06-modular-monolith-blueprint/00-index.md).

## Related skills

- [`azure-well-architected`](../../skills/cloud/microsoft/azure/azure-well-architected/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`architecture-governance`](../../skills/enterprise-architecture/architecture-governance/SKILL.md)
