---
title: Threat Modeling and Secure Design
folder: 12-security-and-zero-trust
order: 1
sources_verified: 2026-12-14
---

# Threat Modeling and Secure Design

Threat modeling is a structured conversation about what you are building, what can go wrong, and what you will do about it, done early enough that the answer is a design change rather than a patch.

> **The principle I use here.** Start from what an attacker can make the system do, not from what the diagram says it does. Trust boundaries are the deliverable. See [Zero-trust AI execution](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/01-zero-trust-ai-execution.md). My agent-security research is in [LAAF](https://arxiv.org/abs/2603.17239) and [Building an auditable security layer for agentic AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/building-an-auditable-security-layer-for-agentic-ai/4495753).

## The process, in four questions

OWASP's threat modeling cheat sheet, quoting the Threat Modeling Manifesto, frames the work around four questions:

1. What are we working on?
2. What can go wrong?
3. What are we going to do about it?
4. Did we do a good enough job?

The first question produces a data-flow diagram with trust boundaries. The second produces threats. The third produces mitigations with owners. The fourth produces a review, and it is the step most teams skip.

## STRIDE as a prompt, not a taxonomy exercise

Microsoft's threat modeling material popularised STRIDE, and its value is coverage: six categories force you to look at parts of the design you would otherwise skip.

| Category | Question for the design | Typical mitigation |
|---|---|---|
| Spoofing | Can a caller claim to be someone else? | Strong authentication, token validation, mTLS |
| Tampering | Can data change in transit or at rest unnoticed? | Signatures, integrity checks, immutable stores |
| Repudiation | Can an actor deny an action? | Audit logs with actor, time and correlation id |
| Information disclosure | Can data reach someone not entitled to it? | Authorization, encryption, minimal data copies |
| Denial of service | Can one caller exhaust a shared resource? | Quotas, rate limits, bulkheads, timeouts |
| Elevation of privilege | Can a caller gain rights they were not granted? | Server-side authorization per operation, least privilege |

Walk each trust boundary and each data store through the six. For a request path that crosses edge, service, database and queue, that is four boundaries times six questions, and the answers are concrete.

## Trust boundaries are the deliverable

Draw the diagram and mark every place where data or control passes between components with different trust: browser to edge, edge to service, service to database, service to third-party API, build pipeline to production. Each boundary needs:

- An authentication mechanism (who is on the other side).
- An authorization decision (what they may do here).
- A validation rule (what shape the data may take).
- A logging rule (what evidence is recorded).

If a boundary has no authentication, you have decided to trust the network. That may be acceptable inside a private subnet with a documented compensating control, but it must be a decision, not a default.

## Secure design principles that survive review

- **Least privilege**, applied to people, services and tokens: a service account that can write one table should not have database owner rights.
- **Fail safe**: on error, deny. A failed authorization check must not fall through to allow.
- **Complete mediation**: every access is checked, including internal calls and message handlers. Authorization only at the edge is the most common finding in internal APIs.
- **Defence in depth**: input validation at the edge, parameterized queries at the data layer, authorization in the handler, and network policy. Each control assumes the others may fail.
- **Secure defaults**: new resources are private, new buckets are encrypted, new endpoints require auth.
- **Separation of duties**: the person who can deploy is not necessarily the person who can approve a production data change.

## Turning it into requirements

Threat modeling output should land in the backlog as testable requirements, not as a document:

```
Requirement: every endpoint that returns tenant data enforces tenant authorization server-side
Verification: automated test with a cross-tenant token expects 403; code review checklist item
Owner: platform team
```

OWASP ASVS is the reference for what "verified" means per level, and it is worth mapping your requirements to its identifiers so an auditor can follow the chain from threat to control to test.

## When to model

- Before a new system or a new trust boundary.
- Before adding a third-party integration or a new data class.
- Before a significant change to authentication or authorization.
- After an incident, as part of the learning loop in [../13-reliability-and-observability/04-incident-response-and-learning.md](../13-reliability-and-observability/04-incident-response-and-learning.md).

A one-hour session with the engineers who will build it beats a two-week review by people who will not.

## Sources

- [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html), OWASP. Supports: the four questions, quoted from the Threat Modeling Manifesto, and the phases that answer them.
- [OWASP Threat Modeling](https://community.owasp.org/Threat_Modeling), OWASP. Supports: threat modeling as identifying, communicating and understanding threats and mitigations.
- [Threat Modeling Tool: STRIDE categories](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-threats), Microsoft. Supports: STRIDE definitions and mitigations.
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), OWASP, ASVS 5.0.0 published 30 May 2025, read 2026-12-14. Supports: the standard as the reference for what verified means.
- [OWASP SAMM](https://owaspsamm.org/), OWASP. Supports: program-level security practices including design review.
- [NIST SP 800-218, Secure Software Development Framework](https://csrc.nist.gov/pubs/sp/800/218/final), NIST. Supports: secure design and review practices.

## Related

- [02-identity-authorization-and-zero-trust.md](02-identity-authorization-and-zero-trust.md)
- [03-application-and-api-security-controls.md](03-application-and-api-security-controls.md)
- [../07-enterprise-architecture/01-enterprise-architecture-practice-and-frameworks.md](../07-enterprise-architecture/01-enterprise-architecture-practice-and-frameworks.md)

## Related skills

- [`threat-modeling-compliance`](../../skills/enterprise-architecture/threat-modeling-compliance/SKILL.md)
- [`owasp-top10-asvs`](../../skills/cybersecurity/owasp-top10-asvs/SKILL.md)
- [`security-practices`](../../skills/software-engineering/security-practices/SKILL.md)
- [`agentic-ai-red-teaming`](../../skills/cybersecurity/agentic-ai-red-teaming/SKILL.md)
