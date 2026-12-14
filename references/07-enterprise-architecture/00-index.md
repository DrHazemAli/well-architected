---
title: Enterprise Architecture and Integration
folder: 07-enterprise-architecture
order: 7
audience: [architect, principal engineer, platform lead]
sources_verified: 2026-12-14
---

# 07 - Enterprise Architecture and Integration

Enterprise architecture is the discipline of keeping many systems, teams and vendors coherent over years; the work that keeps it honest is integration: contracts, versions and ownership contracts and guardrails rather than diagrams.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-enterprise-architecture-practice-and-frameworks.md](01-enterprise-architecture-practice-and-frameworks.md) | What do TOGAF, ArchiMate and the cloud adoption frameworks actually give you? |
| [02-integration-styles-and-patterns.md](02-integration-styles-and-patterns.md) | How should two systems talk, and which integration patterns are documented? |
| [03-api-gateways-bff-and-anti-corruption-layers.md](03-api-gateways-bff-and-anti-corruption-layers.md) | Where does the edge live, and how do you keep vendor models out of your domain? |
| [04-governance-guardrails-and-platform-engineering.md](04-governance-guardrails-and-platform-engineering.md) | How do you set standards that people can actually meet? |

Diagram: [assets/integration-topology.svg](assets/integration-topology.svg) shows gateway, BFF, contexts and an anti-corruption layer around a legacy core.

## The one idea worth carrying

Coherence comes from contracts and ownership, not from central approval. Every system has an owner, every interface has a contract, every exception has an expiry. The frameworks in file 01 are scaffolding for those three facts.

## Related folders

- Context boundaries: [../05-domain-driven-design/03-context-mapping-and-integration-contracts.md](../05-domain-driven-design/03-context-mapping-and-integration-contracts.md)
- Asynchronous integration in depth: [../09-event-driven-messaging/](../09-event-driven-messaging/00-index.md)
- Multi-tenant variants: [../11-saas-architecture/](../11-saas-architecture/00-index.md)

## Related skills

- [`enterprise-integration-patterns`](../../skills/enterprise-architecture/enterprise-integration-patterns/SKILL.md)
- [`platform-engineering`](../../skills/enterprise-architecture/platform-engineering/SKILL.md)
- [`architecture-governance`](../../skills/enterprise-architecture/architecture-governance/SKILL.md)
