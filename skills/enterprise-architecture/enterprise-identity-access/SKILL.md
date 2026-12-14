---
name: enterprise-identity-access
description: >-
  Designs enterprise identity and access: single sign-on with OpenID Connect and SAML, OAuth 2.x
  flows for web, SPA, mobile, daemon and service-to-service apps following current best
  practice (PKCE, no implicit or password grant, BFF for browsers), SCIM provisioning, RBAC vs
  ABAC vs ReBAC, B2B and B2C identity, workload identities and zero trust, with Microsoft Entra
  examples. Use when the user asks about SSO, OAuth, OIDC, SAML, tokens, SCIM, permissions,
  managed identities, guest or customer sign-in, or zero trust.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, identity, oauth, oidc, saml, scim, sso, authorization, rbac, abac, rebac, zero trust, entra"
---

# Enterprise Identity and Access

Identity is the control plane of an enterprise: who (person or workload) can do what, on which
resource, under which conditions, and how that is proven. Good identity architecture uses one
trusted identity provider per population, standard protocols (OIDC, OAuth 2.x, SAML, SCIM),
short-lived tokens bound to a specific audience, no long-lived secrets for workloads,
authorization decided close to the resource, and automated joiner-mover-leaver lifecycle. Bad
identity architecture shows up as passwords in config files, shared service accounts, tokens
accepted by the wrong API and ex-employees with live access.

## When to use

- Adding sign-in or SSO to an application (workforce, partner or customer users).
- Choosing an OAuth flow or reviewing token handling in web, SPA, mobile, desktop, daemon or API code.
- Designing API-to-API and workload authentication (managed identities, federation, client credentials).
- Choosing an authorization model (roles, attributes, relationships) for an application or platform.
- Automating user provisioning and deprovisioning with SCIM.
- Designing B2B partner access or B2C/CIAM customer identity.
- Applying zero trust principles to an architecture.

## When not to use

- General application security (input validation, OWASP issues, secrets scanning): use `security-practices`.
- Azure-wide security baseline, Key Vault, network security, Defender: use `azure-identity-security`.
- Threat models and compliance evidence: use `threat-modeling-compliance`.
- API resource design and rate limiting: use `api-design`.
- Tenant isolation for SaaS data and billing: use `saas-platforms`.

## Core principles

1. **Use standards, not homegrown auth.** OIDC for sign-in, OAuth 2.x for API access, SAML only
   where a partner or product requires it, SCIM for provisioning. Use maintained libraries
   (MSAL or equivalents); never parse protocols by hand.
2. **Follow current best current practice.** Per RFC 9700 (OAuth 2.0 Security BCP): use the
   authorization code flow; public clients MUST use PKCE (prefer `S256`); do not use the implicit
   grant; the resource owner password credentials grant MUST NOT be used; redirect URIs are
   matched exactly; access tokens are audience-restricted; refresh tokens for public clients are
   sender-constrained or rotated. OAuth 2.1 (still an Internet-Draft) consolidates these rules.
3. **Keep tokens out of the browser for sensitive apps.** RFC 10017 (OAuth 2.0 for Browser-Based
   Applications, BCP) strongly recommends a Backend for Frontend (BFF) for business and
   sensitive applications: the server is a confidential client and the browser holds only a
   session cookie.
4. **Workloads use identities, not secrets.** Managed identities inside Azure; workload identity
   federation for GitHub Actions, Kubernetes and other clouds; certificates or private-key JWTs
   only where neither applies. Client secrets are the last resort and expire.
5. **Authorize at the resource, least privilege, explicit audience.** Each API validates issuer,
   audience, signature, expiry and tenant, then applies its own authorization. Tokens for one API
   are never accepted by another (confused deputy).
6. **Zero trust.** Verify explicitly, use least privilege access, assume breach. No implicit
   trust from network location or device ownership; evaluate every request.
7. **Automate the lifecycle.** Provision from the authoritative source (HR system ->
   directory -> apps via SCIM), deprovision immediately on leave, review access periodically.

## Workflow

### 1. Establish populations and trust (ask first)

- Which user populations: employees, contractors, partners (B2B), customers (B2C/CIAM),
  workloads (services, pipelines, agents)?
- Which identity provider is authoritative for each? Existing directories and federations?
- Which apps: built in-house (and their types: web, SPA, mobile, desktop, API, daemon),
  SaaS, legacy on-premises?
- Regulatory needs: MFA requirements, data residency, audit, access reviews.
- Multitenant (your app used by other organisations) or single-tenant?

Output: a population-to-IdP table and an app inventory with app type and protocol.

### 2. Choose protocols and flows per app

Use the [decision guide](#decision-guide) and
[references/oauth-oidc-flows.md](references/oauth-oidc-flows.md). For each app record: protocol,
flow, client type (public/confidential), redirect URIs, token storage, scopes or app roles.

### 3. Design API and workload access

- Each API is its own resource with its own audience and scopes/app roles.
- User-delegated downstream calls: on-behalf-of (Entra) or token exchange (RFC 8693); never
  forward the incoming token to a different audience.
- App-only calls: client credentials with a managed identity or federated credential.
- Pipelines and external workloads: workload identity federation with exact issuer/subject/
  audience matching.
- Detail: [references/entra-patterns.md](references/entra-patterns.md).

### 4. Choose the authorization model

- Coarse access (who may use the app, admin areas): roles (RBAC) via groups or app roles.
- Context-dependent rules (department, classification, region, time): attributes (ABAC).
- Sharing, hierarchies, per-object permissions (documents, folders, projects, tenants):
  relationships (ReBAC).
- Decide where decisions are made (in the service, in a central policy/relationship engine)
  and how they are audited.
- Detail: [references/authorization-models.md](references/authorization-models.md).

### 5. Plan federation and lifecycle

- SSO for each app (OIDC preferred for new apps; SAML where required).
- SCIM provisioning for SaaS and in-house apps that keep local user records; soft-delete on leave.
- Partner access: B2B collaboration (guests) or cross-tenant trust; customer access: a separate
  external (CIAM) tenant.
- Access reviews, entitlement packages with expiry for guests and privileged roles.
- Detail: [references/federation-and-provisioning.md](references/federation-and-provisioning.md).

### 6. Apply zero trust controls

- MFA and phishing-resistant methods for privileged users; conditional access based on user,
  device, location and risk signals.
- Continuous Access Evaluation support in apps where available, so revocation takes effect quickly.
- Privileged access just-in-time, time-bound, approved and audited.
- Log every sign-in and token issuance; alert on anomalies.

### 7. Produce the deliverables

- Identity architecture diagram: populations, IdPs, trust relationships, apps and APIs.
- App registration table: app, type, flow, client type, redirect URIs, scopes/roles, owner.
- Authorization model per application with example policies.
- Lifecycle design: sources of truth, provisioning, deprovisioning SLA, review cadence.
- ADRs for IdP choice, CIAM approach and authorization engine (`architecture-governance`).

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| New web app with server code signs users in | OIDC authorization code flow, confidential client | Tokens stay on the server; standard and well supported |
| SPA handles business or personal data | BFF: server-side confidential client, HttpOnly session cookie | RFC 10017 strongly recommends it; no tokens in JavaScript |
| SPA with no backend and low sensitivity | Authorization code + PKCE in the browser, short-lived tokens, refresh token rotation | Acceptable fallback; implicit flow is not |
| Native mobile or desktop app | Authorization code + PKCE via the system browser (RFC 8252); claimed HTTPS redirect where possible | Embedded web views are prohibited; PKCE protects the code |
| Device without a browser or keyboard (TV, CLI on a server) | Device authorization (device code) flow | Designed for input-constrained devices |
| Daemon or background job, no user | Client credentials with managed identity or federated credential | No secret to leak or rotate |
| API calls another API as the user | On-behalf-of (Entra) or token exchange (RFC 8693) | Preserves user identity and audience restriction |
| CI/CD pipeline deploys to Azure | Workload identity federation (OIDC trust to the pipeline's issuer) | No stored client secret |
| Enterprise customer insists on SAML | SAML 2.0 SSO for that integration; OIDC for everything else | SAML is entrenched in enterprises but harder for SPA/mobile |
| Users must be created in the app before first sign-in | SCIM 2.0 provisioning from the IdP | Automated joiner-mover-leaver |
| Permissions follow job role | RBAC with groups or app roles | Simple and auditable |
| Permissions depend on resource or request attributes | ABAC (for Azure data planes, role assignment conditions) | Fewer role assignments, finer control |
| Permissions follow sharing and hierarchy | ReBAC (Zanzibar-style relationship engine) | Expresses "can view if can view parent folder" naturally |
| Partners need access to your apps | B2B collaboration guests with entitlement management and expiry | Partners use their own credentials; access is reviewable |
| Consumers sign up to your product | Separate external (CIAM) tenant | Separate directory, branding and self-service sign-up |

## Patterns and anti-patterns

```text
✅ SPA -> BFF (confidential client, tokens server-side) -> APIs; browser holds an HttpOnly,
   Secure, SameSite session cookie.
❌ SPA uses the implicit flow and stores tokens in localStorage; any XSS steals them.

✅ Orders API validates iss, aud = its own App ID URI, signature (JWKS by kid), exp, tid,
   then checks the scope or app role for the operation.
❌ API accepts any token signed by the IdP, so a token issued for another API works here.

✅ Container App uses a user-assigned managed identity with a data-plane role scoped to one
   storage container.
❌ Connection string with an account key in app settings, shared by five services.

✅ GitHub Actions deploys with a federated credential trusting
   issuer=https://token.actions.githubusercontent.com, subject=repo:org/app:environment:prod.
❌ A client secret valid for two years stored as a repository secret.

✅ Leaver disabled in HR -> directory account disabled -> SCIM PATCH active=false to every app
   within the provisioning cycle.
❌ Local accounts in each SaaS app, removed by quarterly ticket.
```

## Checklist

- [ ] One authoritative IdP per population; trust relationships documented.
- [ ] No implicit grant and no password (ROPC) grant anywhere; public clients use PKCE with S256.
- [ ] Redirect URIs registered exactly; no wildcards; HTTPS except native loopback.
- [ ] Browser apps handling sensitive data use a BFF; no tokens in localStorage.
- [ ] Native apps use the system browser, not embedded web views.
- [ ] Every API validates signature, issuer, audience, expiry (and tenant for multitenant apps).
- [ ] Clients treat access tokens as opaque; only the resource validates them.
- [ ] Downstream calls use on-behalf-of/token exchange or app credentials, never token forwarding.
- [ ] Workloads use managed identities or federated credentials; remaining secrets have owners and expiry.
- [ ] Authorization model documented; least privilege; privileged roles time-bound and approved.
- [ ] SCIM (or equivalent) provisioning and immediate deprovisioning for every app with local accounts.
- [ ] Guest access has sponsors, expiry and periodic reviews.
- [ ] MFA and conditional access policies cover all users; stronger methods for admins.
- [ ] Sign-in and token logs retained and monitored.

## Sharp edges

- **Confused deputy** — symptom: one API accepts tokens minted for another. Cause: audience not
  validated. Fix: accept only tokens whose `aud` is one of the API's own identifiers.
- **ID token used as an access token** — symptom: API authorizes using an ID token. Cause: mixing
  sign-in and API access. Fix: ID tokens are for the client; APIs accept access tokens only.
- **Mix-up with multiple IdPs** — symptom: codes or tokens from one IdP accepted for another.
  Fix: distinct redirect URIs per IdP and check the `iss` response parameter.
- **Group overage** — symptom: authorization breaks only for users in many groups. Cause: in
  Entra, above 200 groups (JWT) or 150 (SAML) the `groups` claim is replaced by an overage
  indicator. Fix: prefer app roles (`roles` claim) or groups assigned to the application; on
  overage, call Microsoft Graph for memberships.
- **Secret expiry outages** — symptom: production fails when a client secret expires. Fix:
  managed identities or workload identity federation; inventory and alert on remaining secrets.
- **Federation subject mismatch** — symptom: federated sign-in fails with no obvious cause.
  Cause: issuer, subject and audience must match case-sensitively. Fix: copy exact values from
  the issuer's token.
- **Orphaned accounts** — symptom: leavers still have SaaS access. Cause: manual deprovisioning.
  Fix: SCIM with soft-delete; periodic access reviews.
- **Roles explosion** — symptom: hundreds of roles like `Editor_ProjectX_EU`. Fix: ABAC conditions
  or ReBAC for resource-level rules; keep roles coarse.
- **Starting a new CIAM build on a retired product** — Azure AD B2C has not been available to new
  customers since May 1, 2025; new customer identity projects on Microsoft use Microsoft Entra
  External ID in an external tenant.

## Related skills

- `azure-identity-security` — Azure-wide security baseline, Key Vault, Defender, network controls.
- `security-practices` — application security, secrets handling, OWASP.
- `threat-modeling-compliance` — threat models, audit evidence, regulatory mapping.
- `api-design` — scopes in API contracts and error responses for 401/403.
- `saas-platforms` — multitenant SaaS design including tenant onboarding.
- `architecture-governance` — ADRs for identity decisions and policy guardrails.
- `enterprise-integration-patterns` — securing message-based integrations with workload identities.

## Reference files

| File | Read it when |
|------|--------------|
| [references/oauth-oidc-flows.md](references/oauth-oidc-flows.md) | Choosing or reviewing a flow, token validation, BFF, native apps |
| [references/federation-and-provisioning.md](references/federation-and-provisioning.md) | SSO with SAML/OIDC, SCIM provisioning, B2B and B2C lifecycle |
| [references/authorization-models.md](references/authorization-models.md) | Choosing RBAC, ABAC or ReBAC and where to enforce decisions |
| [references/entra-patterns.md](references/entra-patterns.md) | Applying the design with Microsoft Entra: tenants, managed identities, federation, OBO, zero trust |

## Sources

- [RFC 9700: Best Current Practice for OAuth 2.0 Security](https://www.rfc-editor.org/rfc/rfc9700.html) — PKCE, implicit and ROPC guidance, redirect matching, sender-constrained tokens, audience restriction.
- [RFC 10017: OAuth 2.0 for Browser-Based Applications](https://www.rfc-editor.org/info/rfc10017) — BFF, token-mediating backend, browser-based client.
- [OAuth 2.1 Internet-Draft (draft-ietf-oauth-v2-1)](https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/) — status and consolidated requirements.
- [RFC 8252: OAuth 2.0 for Native Apps](https://www.rfc-editor.org/rfc/rfc8252.html) — system browser, redirect options, PKCE.
- [RFC 8693: OAuth 2.0 Token Exchange](https://www.rfc-editor.org/rfc/rfc8693.html) — delegation and impersonation.
- [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) — ID token claims and validation.
- [Microsoft identity platform app types and authentication flows](https://learn.microsoft.com/en-us/entra/identity-platform/authentication-flows-app-scenarios) — flows per app type, OBO, ROPC discouraged.
- [Microsoft identity platform access tokens](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens) — issuer formats, JWKS, validation, clients treat tokens as opaque.
- [Configure group claims and app roles in tokens (Microsoft)](https://learn.microsoft.com/en-us/security/zero-trust/develop/configure-tokens-group-claims-app-roles) — group overage limits, app roles.
- [SAML versus OpenID Connect decision guide (Microsoft Entra)](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/saml-vs-oidc-decision-guide) — when to choose each.
- [Develop a SCIM endpoint for provisioning from Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups) — SCIM requirements and authentication.
- [Workload identity federation (Microsoft Entra Workload ID)](https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation) — federated credentials and matching rules.
- [Managed identities for Azure resources](https://learn.microsoft.com/en-us/entra/identity/managed-identities-azure-resources/overview) — system- vs user-assigned.
- [Microsoft Entra External ID overview](https://learn.microsoft.com/en-us/entra/external-id/external-identities-overview) — workforce vs external tenants, B2B, Azure AD B2C end of sale.
- [What is Azure ABAC?](https://learn.microsoft.com/en-us/azure/role-based-access-control/conditions-overview) — role assignment conditions.
- [OpenFGA authorization concepts](https://openfga.dev/docs/authorization-concepts) — RBAC, ABAC, PBAC, ReBAC and Zanzibar.
- [Develop using Zero Trust principles (Microsoft)](https://learn.microsoft.com/en-us/security/zero-trust/develop/overview) and [NIST SP 800-207 Zero Trust Architecture](https://csrc.nist.gov/Pubs/sp/800/207/Final) — zero trust principles and definition.
