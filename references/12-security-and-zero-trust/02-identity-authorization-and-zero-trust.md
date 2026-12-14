---
title: Identity, Authorization and Zero Trust
folder: 12-security-and-zero-trust
order: 2
sources_verified: 2026-12-14
---

# Identity, Authorization and Zero Trust

Authenticate every caller with a verifiable credential, authorize every operation at the point where it executes, and stop treating network location as evidence of trust.

> **The principle I use here.** Authenticate the object, authorize the consequence. A valid token says who, not what they may do to this record. See [Capability-scoped authorization](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/03-capability-scoped-authorization.md).

## Authentication

For user-facing systems the documented stack is OAuth 2.0 for delegated authorization and OpenID Connect for identity, with the OAuth 2.0 Security Best Current Practice (RFC 9700) covering the mitigations that years of real-world attacks made necessary: authorization code flow with PKCE, exact redirect URI matching, no implicit flow, and sender-constrained tokens where the platform allows.

Token validation is where most implementations fail. Verify all of these, every time:

| Check | Why |
|---|---|
| Signature against the issuer's published keys | Rejects forged tokens |
| Issuer (`iss`) | Rejects tokens from another tenant or environment |
| Audience (`aud`) | Rejects a token minted for a different API |
| Expiry and not-before | Limits the window after theft |
| Algorithm | Prevents algorithm confusion attacks |
| Tenant or scope claims your service relies on | Prevents cross-tenant use |

Multi-factor authentication belongs on privileged and administrative paths at minimum. Where the business allows it, phishing-resistant factors such as passkeys are the documented direction, and NIST SP 800-63B is the reference for authenticator requirements.

## Authorization

Authorization decisions belong next to the operation, per [../03-clean-architecture/03-use-cases-and-application-boundaries.md](../03-clean-architecture/03-use-cases-and-application-boundaries.md), and must be enforced server-side on every path, including internal APIs and message handlers.

| Model | Fits when | Watch out |
|---|---|---|
| RBAC | Roles map cleanly to job functions | Role explosion; roles that imply data access they should not |
| ABAC | Decisions depend on attributes (tenant, data class, time) | Policy complexity and testing |
| ReBAC or relationship-based | Access follows relationships (owner, shared with, member of) | Requires a graph and a policy engine |

The architectural pattern that keeps this testable separates a policy decision point from enforcement: a component that answers "may this subject perform this action on this resource", and enforcement points at each entry. Azure's zero trust guidance and NIST SP 800-207 both describe the split, along with the requirement that the decision uses current context rather than a cached assumption.

Two defaults prevent most authorization findings:

- **Deny by default.** An endpoint with no explicit policy is closed, not open.
- **Object-level checks.** Verifying that a user is authenticated is not verifying that they may access this specific record. Broken object level authorization is the first risk in OWASP's API Security Top 10.

## Zero trust, in the terms NIST uses

NIST SP 800-207 defines zero trust architecture as principles rather than a product:

1. All data sources and computing services are resources; no resource is inherently trusted.
2. All communication is secured regardless of network location.
3. Access is granted per session, not per network.
4. Access policy is dynamic and uses observable identity and device state.
5. The enterprise monitors and measures the integrity of assets.
6. Authentication and authorization are strictly enforced before access.
7. Telemetry is collected to improve policy.

For an application architect the translation is: service-to-service calls carry identity (workload identity or mTLS), policies are evaluated per request, and the network is one signal among several rather than the gate. Microsoft's guidance adds the operational framing of explicit verification, least privilege and assumed breach.

## Service-to-service identity

- **Workload identity** (managed identity, workload identity federation) instead of long-lived secrets in configuration.
- **Mutual TLS** where the platform provides it, with certificate rotation automated.
- **Short-lived tokens** with a narrow audience, so a leaked credential expires quickly.
- **Network policy** as an additional control, never the only one.

## What to verify in a review

- Every endpoint has an explicit policy, and the default is deny.
- Object-level authorization is tested with a second tenant's identifier.
- Token validation checks issuer, audience, expiry and algorithm.
- Internal calls carry identity and are authorized by the callee.
- Administrative actions are separately authorized, logged and reviewable.
- Cached authorization decisions have an expiry and are invalidated on role change.

## Sources

- [NIST SP 800-207: Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final), NIST. Supports: the seven tenets and the policy decision and enforcement model.
- [Microsoft zero trust guidance](https://learn.microsoft.com/en-us/security/zero-trust/zero-trust-overview), Microsoft. Supports: verify explicitly, least privilege, assume breach.
- [RFC 6749: OAuth 2.0](https://www.rfc-editor.org/rfc/rfc6749.html) and [RFC 9700: OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700.html), IETF. Supports: PKCE for public clients, exact redirect URI matching, and the discouragement of the implicit grant.
- [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html), OpenID Foundation. Supports: the ID token and its claims.
- [OWASP API Security Top 10](https://api-security.owasp.org/editions/2023/en/0x11-t10), OWASP. Supports: broken object level authorization and related API risks.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), OWASP. Supports: authorization enforced on the server, not the client.
- [NIST SP 800-63B](https://pages.nist.gov/800-63-3/sp800-63b.html), NIST. Supports: authenticator and MFA requirements.

## Related

- [01-threat-modeling-and-secure-design.md](01-threat-modeling-and-secure-design.md)
- [03-application-and-api-security-controls.md](03-application-and-api-security-controls.md)
- [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md)

## Related skills

- [`authorization-design`](../../skills/software-engineering/authorization-design/SKILL.md)
- [`enterprise-identity-access`](../../skills/enterprise-architecture/enterprise-identity-access/SKILL.md)
- [`azure-identity-security`](../../skills/cloud/microsoft/azure/azure-identity-security/SKILL.md)
- [`api-security`](../../skills/cybersecurity/api-security/SKILL.md)
