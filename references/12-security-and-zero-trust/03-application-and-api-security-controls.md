---
title: Application and API Security Controls
folder: 12-security-and-zero-trust
order: 3
sources_verified: 2026-12-14
---

# Application and API Security Controls

Most application breaches use a short list of well-documented weaknesses, so the controls are known: enforce authorization on objects, parameterize queries, validate input, encode output, and log the decisions that matter.

> **The principle I use here.** Every input is untrusted until it is parsed into a canonical object. Validation after the sink is decoration. See [Canonical identity and representation security](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/02-canonical-identity-and-representation-security.md). The cross-layer view is in [The hidden boundaries of modern AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-boundaries-of-modern-ai/4522995).

## The documented risk lists

OWASP Top 10:2025 covers web application risks and OWASP API Security Top 10:2023 covers the API-specific ones. They overlap heavily, and both map to concrete controls in a code review checklist. The 2025 list was read on 2026-12-14. Its ten categories are A01 broken access control, which now absorbs server-side request forgery, A02 security misconfiguration, A03 software supply chain failures, A04 cryptographic failures, A05 injection, A06 insecure design, A07 authentication failures, A08 software or data integrity failures, A09 security logging and alerting failures, and A10 mishandling of exceptional conditions. The ten API categories were read on the API Security edition page.

| Risk (2025 category) | Control |
|---|---|
| A01 broken access control, including server-side request forgery | Server-side authorization per operation and per object; deny by default; tests with a second tenant's id; allow-list outbound destinations and block link-local and metadata addresses |
| Broken object level authorization (API1) | Check ownership of the specific record, not just the endpoint's role |
| A05 injection | Parameterized queries or ORM bindings; never string-concatenated SQL; validate and allow-list input |
| A07 authentication failures | The token validation list in [02-identity-authorization-and-zero-trust.md](02-identity-authorization-and-zero-trust.md) |
| A02 security misconfiguration | Private by default, no directory listing, no verbose errors in production, hardened headers |
| A03 software supply chain failures | Dependency scanning in CI, SBOM, patch SLA |
| A08 software or data integrity failures | Signed artifacts, verified updates, pinned dependencies |
| A09 security logging and alerting failures | Log auth decisions and admin actions, redact secrets, alert on anomalies |
| A06 insecure design and A10 mishandling of exceptional conditions | Threat modelling before build; explicit error paths that fail closed |

## Input, output and state

- **Validate input at the boundary** with an allow-list of shape and range, then pass typed objects inward. Rejecting is cheaper than sanitising.
- **Encode output** for its context (HTML, attribute, URL, JavaScript, SQL). Output encoding, not input stripping, is the control that survives.
- **Parameterize queries** without exception. An ORM does not remove the need to avoid raw string composition.
- **Bound request sizes** (body, headers, uploads, JSON depth) so a single request cannot exhaust memory.
- **Mass assignment**: bind only the fields a client may set. An entity bound directly from JSON is how a user sets their own admin flag.
- **Idempotency and replay**: protect state-changing endpoints with idempotency keys where retries are expected, and verify webhook signatures before acting on them.

## Transport and data protection

- TLS 1.3 (RFC 8446) where supported, TLS 1.2 minimum otherwise, with HSTS on public endpoints.
- Encryption at rest with keys you control where the data class requires it, and per-tenant keys where the contract requires crypto-shredding.
- Minimise copies: a read model, a search index and an analytics export are all copies of personal data, each needing the same classification and access control.
- Redact secrets, tokens and personal data at the logger, not at the reader. A log pipeline with raw tokens is a credential store with no access control.

## Rate limiting and resource consumption

Every unauthenticated endpoint needs a limit; every authenticated endpoint needs a per-principal limit. Unlimited resource consumption appears on both OWASP lists because it is both a denial-of-service risk and a cost risk. The mechanisms are in [../14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md](../14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md).

## Errors and information disclosure

Return a stable error shape (RFC 9457 Problem Details) with a correlation id, and keep stack traces, SQL text and internal hostnames out of responses. Log the detail server-side against that correlation id. This is a security control and an operability one, since it is the same identifier needed in [../13-reliability-and-observability/03-observability-and-telemetry.md](../13-reliability-and-observability/03-observability-and-telemetry.md).

## Verification, not assertion

Controls are claims until tested. Three cheap practices:

1. **ASVS mapping**: take ASVS 5.0.0, choose the verification level that matches the exposure of the system, and track which requirements are verified, by which test. The level definitions are in the standard itself, so read them there rather than from a summary.
2. **Security tests in CI**: authorization tests per endpoint, header checks, dependency audit, secret scanning.
3. **Abuse-case review**: for each feature, ask what it allows a malicious authenticated user to do, not only what an anonymous attacker can do. Most damage is done by legitimate accounts.

## Sources

- [OWASP Top 10:2025](https://owasp.org/Top10/2025/0x00_2025-Introduction/), OWASP, read 2026-12-14. Supports: the ten 2025 categories, and the note that SSRF is folded into A01. The 2021 edition was cited in an earlier draft and is superseded.
- [OWASP API Security Top 10:2023](https://api-security.owasp.org/editions/2023/en/0x11-t10), OWASP. Supports: all ten API categories, read on the edition page, including API1 broken object level authorization and API7 server-side request forgery.
- [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/), OWASP. Supports: per-control implementation guidance.
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), OWASP, ASVS 5.0.0 published 30 May 2025, read 2026-12-14. Supports: verification requirements for designing, developing and testing an application.
- [RFC 8446: TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.html) and [RFC 9457: Problem Details](https://www.rfc-editor.org/rfc/rfc9457.html), IETF. Supports: problem details as a standard error body.
- [NIST SP 800-53 Rev. 5](https://csrc.nist.gov/pubs/sp/800/53/r5/final), NIST. Supports: control catalogue for regulated environments.

## Related

- [02-identity-authorization-and-zero-trust.md](02-identity-authorization-and-zero-trust.md)
- [04-supply-chain-secrets-and-secure-delivery.md](04-supply-chain-secrets-and-secure-delivery.md)
- [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md)

## Related skills

- [`security-practices`](../../skills/software-engineering/security-practices/SKILL.md)
- [`api-security`](../../skills/cybersecurity/api-security/SKILL.md)
- [`injection-defense`](../../skills/cybersecurity/injection-defense/SKILL.md)
- [`owasp-top10-asvs`](../../skills/cybersecurity/owasp-top10-asvs/SKILL.md)
