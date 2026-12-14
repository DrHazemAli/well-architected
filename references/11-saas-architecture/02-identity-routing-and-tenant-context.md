---
title: Identity, Routing and Tenant Context
folder: 11-saas-architecture
order: 2
sources_verified: 2026-12-14
---

# Identity, Routing and Tenant Context

The tenant must be derived from a verified token, propagated explicitly through every call, and enforced at the data layer, because any tenant value that a client can set is a cross-tenant breach waiting for a curious user.

> **The principle I use here.** The token is not the tenant; the verified claim is. Resolve identity once, then carry it explicitly. See [Canonical identity and representation security](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/02-canonical-identity-and-representation-security.md).

## Resolving the tenant

| Mechanism | Example | Trust level |
|---|---|---|
| Token claim | `tenant_id` claim in a validated JWT | Strong, if the token issuer is trusted and the claim is verified |
| Subdomain | `acme.app.example.com` | Medium: must be checked against the token's tenant |
| Path segment | `/tenants/acme/orders` | Weak alone: must match the token |
| Header | `X-Tenant-Id` | Never trusted alone |

The rule: the client may suggest a tenant, but the server derives the authoritative tenant from the verified token and rejects a mismatch. That is design judgement, not a documented rule: the OIDC specification defines the token and its claims, and the OWASP authorization guidance requires server-side enforcement, but neither states this rule in these words. Accepting a header as the source of truth turns tenant isolation into an authorization bug that every endpoint inherits.

## Propagating it

- **Per request**: middleware validates the token, resolves the tenant, and puts it in a scoped context service. Nothing reads the raw header afterwards.
- **Per query**: the data layer requires the tenant context and adds the predicate. Missing context is an exception, not a default.
- **Per cache key**: every cache key includes the tenant. A cache without tenant in the key is a data leak with a TTL.
- **Per background job**: the job message carries the tenant explicitly; the worker establishes the tenant scope before handling, per the scope rules in [../04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md](../04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md).
- **Per outbound call**: propagate the tenant in the token or a signed header, and have the callee verify it against its own records rather than trusting the caller blindly.

## Administrative and support access

Support staff need to see tenant data, and that path is the most abused in real incidents. Make it explicit:

- A separate role with a separate authorization check, never a flag on a normal user.
- Time-boxed access with a reason code, recorded in an audit log that the tenant can be shown.
- No ability to impersonate silently; either the customer consents, or the action is logged and disclosed.
- Cross-tenant aggregate views read from a dedicated reporting path with its own controls.

## Provisioning and offboarding

Tenant lifecycle events are security events:

1. **Provision**: create the tenant record, the data scope (schema, key, row policies), the identity binding, and the default quotas, in one idempotent operation.
2. **Suspend**: revoke tokens, keep data, block writes, and record who suspended it and why.
3. **Delete**: export, verify, then destroy data and keys. Crypto-shredding per tenant makes deletion verifiable, and it is the practical answer when backups retain copies for months.

## Tests that must exist

- A request with a token for tenant A and a path or header for tenant B is rejected.
- A query executed without tenant context throws.
- A cache read for tenant A never returns tenant B's value, tested with colliding keys.
- A background job for tenant A cannot read tenant B's rows.
- A deleted tenant's token is rejected immediately, not at token expiry.

These are cheap tests, and they are the only evidence that the isolation design is real rather than aspirational.

## Sources

- [Tenancy models](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models), Microsoft. Supports: isolation properties per model.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: identity and tenant isolation guidance for SaaS.
- [Multitenant SaaS solution architecture](https://learn.microsoft.com/en-us/azure/architecture/guide/saas-multitenant-solution-architecture/), Microsoft. Supports: multitenant architecture considerations.
- [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html), OpenID Foundation. Supports: token claims and identity verification.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), OWASP. Supports: server-side authorization enforcement.
## Related

- [01-tenancy-models-and-isolation.md](01-tenancy-models-and-isolation.md)
- [../12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md](../12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md)
- [../04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md](../04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md)

## Related skills

- [`multi-tenancy-architecture`](../../skills/software-design/multi-tenancy-architecture/SKILL.md)
- [`enterprise-identity-access`](../../skills/enterprise-architecture/enterprise-identity-access/SKILL.md)
- [`authorization-design`](../../skills/software-engineering/authorization-design/SKILL.md)
- [`azure-identity-security`](../../skills/cloud/microsoft/azure/azure-identity-security/SKILL.md)
