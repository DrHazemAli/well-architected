---
title: Security and Zero Trust
folder: 12-security-and-zero-trust
order: 12
audience: [engineer, architect, security reviewer]
sources_verified: 2026-12-14
---

# 12 - Security and Zero Trust

Security in architecture is a set of explicit boundaries and verified decisions: who is calling, what they are allowed to do here, what evidence proves it, and what happens when any of those is false.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-threat-modeling-and-secure-design.md](01-threat-modeling-and-secure-design.md) | What can go wrong, and how do you find it before an attacker does? |
| [02-identity-authorization-and-zero-trust.md](02-identity-authorization-and-zero-trust.md) | How do you authenticate, authorize and stop trusting the network? |
| [03-application-and-api-security-controls.md](03-application-and-api-security-controls.md) | Which controls belong in the application and API layer? |
| [04-supply-chain-secrets-and-secure-delivery.md](04-supply-chain-secrets-and-secure-delivery.md) | How do you keep the build, the dependencies and the secrets trustworthy? |

Diagram: [assets/trust-boundaries.svg](assets/trust-boundaries.svg) shows trust boundaries around edge, services, data and build pipeline.

## Scope and intent

This material is defensive: design controls, verification, and detection. It does not include attack tooling, exploitation steps or evasion techniques, and nothing here is a substitute for a qualified security review of your own system.

## Related folders

- Tenant isolation as a security boundary: [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md)
- Edge controls: [../07-enterprise-architecture/03-api-gateways-bff-and-anti-corruption-layers.md](../07-enterprise-architecture/03-api-gateways-bff-and-anti-corruption-layers.md)
- Detection and response: [../13-reliability-and-observability/04-incident-response-and-learning.md](../13-reliability-and-observability/04-incident-response-and-learning.md)

## Related skills

- [`threat-modeling-compliance`](../../skills/enterprise-architecture/threat-modeling-compliance/SKILL.md)
- [`authorization-design`](../../skills/software-engineering/authorization-design/SKILL.md)
- [`software-supply-chain`](../../skills/software-engineering/software-supply-chain/SKILL.md)
