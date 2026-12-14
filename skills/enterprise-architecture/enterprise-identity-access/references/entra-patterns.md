# Applying the design with Microsoft Entra

Vendor-neutral principles in `SKILL.md` apply to any IdP. This file maps them to Microsoft Entra.

## Tenants and populations

| Population | Entra construct | Notes |
|------------|-----------------|-------|
| Employees, contractors | Workforce tenant | Conditional Access, Entra ID Governance, SSO to Microsoft 365 and SaaS |
| Partners | Guests in the workforce tenant (B2B collaboration), B2B direct connect for Teams shared channels | Cross-tenant access settings per partner |
| Customers (consumers or business customers) | External tenant (Microsoft Entra External ID) | Separate directory and app registrations; SSO not to Microsoft 365 |
| Workloads | Managed identities, app registrations with federated credentials | Prefer no secrets |

Azure AD B2C is no longer available for new customers to purchase (effective May 1, 2025); plan
new CIAM on External ID.

## Flows on the Microsoft identity platform

| App | Flow (per Microsoft's app-scenario guidance) |
|-----|-----------------------------------------------|
| SPA | Authorization code with PKCE (MSAL.js 2.x and later) |
| Web app signing in users | Authorization code (OIDC middleware or MSAL) |
| Web app calling APIs | Authorization code, tokens in a token cache |
| Web API calling APIs as the user | On-behalf-of |
| Desktop / mobile | Interactive authorization code with PKCE |
| Device without browser | Device code |
| Daemon | Client credentials (app-only permissions) |

Microsoft states that the username/password (ROPC) flow is not recommended, is no longer
considered secure, cannot satisfy MFA or Conditional Access, and exists only for legacy reasons.

## Workload identities

### Managed identities (workloads running in Azure)

| | System-assigned | User-assigned |
|-|-----------------|---------------|
| Lifecycle | Tied to the resource; deleted with it | Independent resource; delete explicitly |
| Sharing | One resource | Many resources |
| Fits | Single-resource workloads | Multi-resource workloads, pre-authorised identities, frequently recycled compute |

Microsoft recommends user-assigned managed identities for Microsoft services because they can be
provisioned before compute, shared, and keep permissions stable when resources are recycled.
Grant each identity the narrowest data-plane role at the narrowest scope.

### Workload identity federation (workloads outside Azure, or app registrations)

- Configure a **federated identity credential** on a user-assigned managed identity or an app
  registration that trusts tokens from an external OIDC issuer (GitHub Actions, any Kubernetes
  cluster including AKS/EKS/GKE, Google Cloud, AWS, SPIFFE/SPIRE, Azure Pipelines).
- The workload obtains a token from its own IdP and exchanges it at Microsoft identity platform
  for an access token; no secret or certificate is stored.
- `issuer`, `subject` and `audience` in the credential must match the external token
  **case-sensitively**.
- Tokens issued by Microsoft Entra itself cannot be used as the external token.
- Scope the `subject` tightly (for example one repository and one environment), so a branch or
  fork cannot obtain production access.

## API access patterns

```text
User ─▶ Web app / BFF (confidential client)
          │ authorization code + PKCE ─▶ token for Orders API (aud = api://orders)
          ▼
       Orders API ── validates iss/aud/sig/exp, checks scp "Orders.Read"
          │ on-behalf-of ─▶ token for Inventory API (aud = api://inventory)
          ▼
       Inventory API ── validates its own audience and scope
          │ managed identity ─▶ token for Azure SQL / Storage (app-only)
          ▼
       Data store
```

- Expose scopes for delegated access and app roles for app-only access on each API registration.
- Clients request only the scopes they need; admins consent to application permissions.
- APIs accept only tokens whose `aud` is one of their own identifiers (see the access token
  validation steps in `oauth-oidc-flows.md`).

## Authorization data in tokens

- App roles appear in the `roles` claim; define a baseline non-privileged role.
- Group claims overflow above 200 groups in JWTs (150 in SAML); the token then carries an overage
  indicator and the app must call Microsoft Graph. Prefer app roles or "groups assigned to the
  application" (direct membership only, requires at least a P1 licence).

## Zero trust in practice

Principles: verify explicitly, use least privilege access, assume breach. NIST SP 800-207 defines
zero trust as moving defences from network perimeters to users, assets and resources, with no
implicit trust from network location or device ownership, and authentication and authorization
before each session.

| Principle | Entra / Azure controls |
|-----------|------------------------|
| Verify explicitly | MFA, Conditional Access on user, device, location and risk; token validation in every API; Continuous Access Evaluation support in apps |
| Least privilege | Narrow scopes and app roles; managed identities with narrow data-plane roles; ABAC conditions; time-bound privileged roles with approval |
| Assume breach | Short token lifetimes, sender-constrained tokens where supported, segmentation, sign-in and audit logs monitored, no long-lived secrets |

Developer practices from Microsoft's zero trust guidance: reduce over-privileged permissions,
design delegated and application permission strategies, use managed identities when there is no
user, and support Continuous Access Evaluation so revocations take effect quickly.

## Governance hooks

- Inventory app registrations and enterprise apps with owners; alert on secrets and certificates
  near expiry.
- Access reviews for guests, privileged roles and sensitive apps.
- Entitlement management access packages with expiry for project and partner access.
- Record IdP, tenant model and CIAM decisions as ADRs (`architecture-governance`); Azure-wide
  security controls are in `azure-identity-security`.
