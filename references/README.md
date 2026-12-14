---
title: Architecture notes
kind: index
compiled: 2026-12-14
sources_verified: 2026-12-14
---

# Architecture notes

Working notes for the decisions that have to survive a review: how to structure a system, how to defend the structure, and how to keep it running. Fourteen folders, 57 chapters, each with an index, a diagram and the sources behind it.

Every note opens with the principle I apply, then the guidance, the cost and the failure mode. The examples lean Microsoft/Azure because that is the stack I work in; AWS and Google Cloud are named where they differ. The method comes from [Hazem's Principles](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/README.md), and each chapter links the principle it uses.

## The fourteen folders

| # | Folder | Focus |
|---|---|---|
| 01 | [well-architected foundations](01-well-architected-foundations/00-index.md) | Pillars, quality attributes, style selection, reviews and decision records |
| 02 | [clean code](02-clean-code/00-index.md) | Naming, SOLID, refactoring, testing, delivery hygiene |
| 03 | [clean architecture](03-clean-architecture/00-index.md) | Dependency rule, ports and adapters, use cases, boundary enforcement |
| 04 | [dependency injection](04-dependency-injection/00-index.md) | IoC, lifetimes, composition root, anti-patterns |
| 05 | [domain-driven design](05-domain-driven-design/00-index.md) | Bounded contexts, aggregates, context mapping, domain events |
| 06 | [modular monolith](06-modular-monolith-blueprint/00-index.md) | Module anatomy, enforcement, extraction path |
| 07 | [enterprise architecture](07-enterprise-architecture/00-index.md) | Frameworks, integration styles, gateways and BFFs, guardrails |
| 08 | [CQRS read models](08-cqrs-read-models/00-index.md) | CQRS levels, projections, rebuild, failure modes |
| 09 | [event-driven messaging](09-event-driven-messaging/00-index.md) | Broker models, outbox and CDC, event sourcing, idempotency |
| 10 | [count reconciliation](10-count-reconciliation/00-index.md) | Consistency models, double-entry ledgers, drift detection, sagas |
| 11 | [SaaS architecture](11-saas-architecture/00-index.md) | Tenancy models, tenant context, noisy neighbours, metering |
| 12 | [security and zero trust](12-security-and-zero-trust/00-index.md) | Threat modeling, identity and authorization, API controls, supply chain |
| 13 | [reliability and observability](13-reliability-and-observability/00-index.md) | SLOs and budgets, resilience, telemetry, incidents |
| 14 | [scale and performance](14-scale-and-performance/00-index.md) | Capacity, caching, partitioning, queues and rate limits |

## How to use these notes

1. Start with [MAP.md](MAP.md) and pick a path: architect, engineer, or reliability and security.
2. Read folder 01 first if the vocabulary is new. The rest assumes it.
3. Open a folder through its `00-index.md`; it lists the chapters and the question each one answers.
4. When you need to defend a claim, follow the Sources section. [SOURCES.md](SOURCES.md) collects every external source in one place.
5. Each note ends with the skills that pair with it. Load the skill for the procedure; read the chapter for the reasoning.

## Checks

```bash
python3 verify.py            # structure, front matter and internal links
python3 verify.py --online   # also re-check every external URL
```

The script prints the result and exits non-zero if a folder is malformed, a file has no title, or an internal link is broken. It does not write a report file.

## Scope

The security material in folder 12 is defensive: design controls, verification and detection. It contains no attack tooling, exploitation steps or evasion technique. Nothing here replaces a review of your own system or a legal review of a contract.

Examples use illustrative names and numbers. They are not descriptions of a real system.

## The research behind the method

The principles are not a generic best-practice list. They come out of a body of published work on AI architecture, security, mission-critical systems and verification:

- [The hidden boundaries of modern AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-boundaries-of-modern-ai/4522995)
- [The hidden memory architecture of LLMs](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-memory-architecture-of-llms/4485367)
- [AI didn't break your production, your architecture did](https://techcommunity.microsoft.com/blog/educatordeveloperblog/ai-didn%E2%80%99t-break-your-production-%E2%80%94-your-architecture-did/4482848)
- [The hidden architecture of nano-architectures](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-architecture-of-nano-architectures/4493391)
- [Building an auditable security layer for agentic AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/building-an-auditable-security-layer-for-agentic-ai/4495753)
- [The silent collapse](https://drhazemali.com/blog/the-silent-collapse-deep-stack-hardware-software-failure-modes)
- [From silicon to pixels](https://drhazemali.com/blog/from-silicon-to-pixels-why-no-ai-agent-can-ship-a-production-browser)
- [LAAF: Logic-layer Automated Attack Framework](https://arxiv.org/abs/2603.17239)
