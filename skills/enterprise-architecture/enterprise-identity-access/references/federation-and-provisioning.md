# Federation, SSO and provisioning

## SSO protocol choice

| Choose | When |
|--------|------|
| OIDC | New apps, cloud-native SaaS, SPAs, mobile, multitenant distribution; also gives OAuth access tokens for APIs |
| SAML 2.0 | Enterprise customers or procurement require it; legacy IdPs that support only SAML; existing working SAML integrations |
| Both | Mixed customer base; widest compatibility for a SaaS product |

Microsoft's decision guide: if unsure, default to OIDC for new SaaS development. SAML is
XML-based and harder to support in SPAs and mobile apps; OIDC is JSON/JWT-based with automated
discovery.

SAML integration checklist:

- Validate the assertion signature against the IdP certificate you configured; reject unsigned
  assertions; check `Audience`, `Recipient`, `NotOnOrAfter` and `InResponseTo`.
- Plan for IdP signing certificate rollover (publish metadata URLs rather than pasting
  certificates where the product allows).
- Map a stable, unique identifier to your user record (not email).
- Use a well-maintained SAML library; never hand-parse XML signatures.

## Multitenant SaaS SSO

- Let each customer bring their own IdP (OIDC and/or SAML) per tenant; record the issuer per
  tenant and accept tokens only from that issuer for that tenant.
- Key users by (issuer, subject) and map to your tenant; do not trust a domain in an email
  address to choose the tenant without verification.
- Offer SCIM so customers can automate their joiner-mover-leaver process in your product.

## Joiner, mover, leaver

```text
HR system (source of truth)
   │  hire / change / termination
   ▼
Directory (Entra ID or other IdP) ── groups, app roles, entitlement packages
   │  SCIM 2.0 provisioning
   ▼
Applications (SaaS and in-house) ── local profile, licences, permissions
```

| Event | Directory action | App action |
|-------|------------------|------------|
| Joiner | Create account, assign birthright groups/roles | SCIM create user, add to groups |
| Mover | Change attributes, groups; remove old access | SCIM PATCH attributes and memberships |
| Leaver | Disable account, revoke sessions and refresh tokens | SCIM PATCH `active=false` (soft delete), later hard delete per retention |

Run periodic access reviews for privileged roles, guests and sensitive apps.

## SCIM 2.0

SCIM is defined in RFC 7642 (concepts), RFC 7643 (core schema) and RFC 7644 (protocol).

Endpoints and operations an app should implement to receive provisioning from Microsoft Entra ID:

| Requirement | Detail |
|-------------|--------|
| `/Users` | Required: create, get by `id`, query, PATCH, list with pagination |
| `/Groups` | Optional; requires PATCH support; `displayName` unique |
| `/Schemas` | Listed as required for schema discovery |
| Filtering | Users by `userName` (and `externalId`), groups by `displayName`; Entra uses only `eq` and `and` |
| Query responses | `ListResponse`; no match returns 200 with `totalResults: 0` and empty `Resources` |
| Soft delete | Disable sends PATCH `active=false`; the user must still be returned by GET and queries |
| PATCH ops | `Add`, `Replace`, `Remove` matched case-insensitively |
| Content type | `application/scim+json` |
| Transport | HTTPS with TLS 1.2 |
| Not supported by Entra | `/Bulk`, the `entitlements` attribute |

Disable request Entra sends:

```json
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{ "op": "Replace", "path": "active", "value": false }]
}
```

Authentication of the SCIM endpoint (Entra):

- OAuth 2.0 client credentials grant, with each customer supplying its own client ID and secret.
- Workload identity federation: Entra presents a signed JWT assertion; validate it against Entra's
  JWKS; no stored secret.
- Long-lived bearer tokens: supported for existing and non-gallery apps, not for new apps.
- Entra-issued bearer tokens with a blank secret: for testing only.
- Username/password is not supported.

Entra runs an initial cycle and then incremental cycles (about every 40 minutes, per the
tutorial); "Test connection" queries a random value and expects an empty `ListResponse`.

Design tips:

- Store attribute values exactly as sent; do not transform them.
- Treat `externalId` as the IdP's key and your `id` as yours; never change your `id`.
- Make PATCH idempotent: provisioning retries.
- Log every provisioning request with the IdP's request identifiers for support.

## B2B: partner and supplier access

Options with Microsoft Entra (workforce tenant):

| Option | What it does | Use when |
|--------|--------------|----------|
| B2B collaboration | Invites partners as guest users who sign in with their own credentials; guests can be in groups and get access like employees | Partners need your apps, SharePoint, Teams, line-of-business apps |
| B2B direct connect | Two-way trust between Entra organisations for Teams shared channels; users are not added as guests | Close collaboration in Teams shared channels |
| Cross-tenant access settings | Inbound/outbound policies per partner organisation; can trust partners' MFA and device claims | Fine-grained control over which partners, users and apps |
| Entitlement management | Access packages with request, approval, review and expiry | Guests need a sponsor and must lose access automatically |

Guest governance rules:

- Every guest has a sponsor and an expiry; review regularly.
- Trust partner MFA only for partners whose policies you have assessed.
- Do not give guests broad directory browsing rights; restrict default guest permissions.

## B2C / CIAM: customer identity

- Keep customers in a separate directory from employees. With Microsoft Entra External ID this is
  an **external tenant**: separate directory, app registrations, branding, self-service sign-up,
  social and email one-time passcode sign-in, custom attributes.
- Azure AD B2C has not been available to new customers since May 1, 2025, and Microsoft describes
  it as a legacy CIAM solution; existing B2C tenants should check Microsoft's B2C FAQ for their
  situation before planning changes.
- Design for: account linking (one person, several sign-in methods), progressive profiling,
  consent capture, account recovery, fraud and bot protection on sign-up, data residency, and
  user data export/deletion requests.
- Use OIDC with authorization code + PKCE for customer apps; a BFF for web.
