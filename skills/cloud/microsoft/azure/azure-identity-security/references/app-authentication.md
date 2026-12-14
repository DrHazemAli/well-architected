# User sign-in and API protection with Microsoft Entra ID

Summarized from "OAuth 2.0 and OpenID Connect protocols in the Microsoft identity platform" and
related pages listed at the end.

## Roles in the protocol

| Role | In practice |
|------|-------------|
| Authorization server | The Microsoft identity platform: authenticates users, issues tokens |
| Client | Your web app, SPA, mobile/desktop app, or an API calling another API |
| Resource owner | Usually the signed-in user |
| Resource server | Your web API, which validates bearer tokens |

## App registration essentials

- **Application (client) ID** — identifies the app and appears in the tokens issued for it.
- **Redirect URI** — where the browser returns after sign-in; register exact URIs only.
- **Sign-in audience** — decides the `{issuer}` segment of the endpoints:

| `{issuer}` value | Who can sign in |
|------------------|-----------------|
| `common` | Work or school accounts and Microsoft accounts |
| `organizations` | Work or school accounts only |
| `consumers` | Microsoft accounts only |
| Tenant ID or domain | Users of one tenant |

Endpoints (v2.0):

```text
https://login.microsoftonline.com/{issuer}/oauth2/v2.0/authorize
https://login.microsoftonline.com/{issuer}/oauth2/v2.0/token
```

## Tokens

| Token | Used by | Notes |
|-------|---------|-------|
| ID token | The client, to sign the user in | Not for calling APIs |
| Access token | Sent to the resource server (API) | Carries the permissions granted |
| Refresh token | The client, to get new tokens | Sensitive; only the authorization server should consume it |

All are JWT bearer tokens.

## Which flow

| Scenario | Flow |
|----------|------|
| Web app, SPA, mobile or desktop app signing in a user | Authorization code (with OpenID Connect for sign-in) |
| Daemon, script, background service with no user | Client credentials (use a managed identity or federated credential instead of a secret where possible) |
| API calling another API for the signed-in user | On-behalf-of |
| Sign-in, sign-out, single sign-on | OpenID Connect |

## Implementation rules

- Use MSAL or your framework's Microsoft identity integration. Microsoft strongly advises against
  writing your own auth library or raw HTTP calls for these flows.
- Keep client secrets out of web apps where you can: for Azure-hosted confidential clients prefer
  managed identity or federated credentials (see `workload-identity-federation.md`).
- An API must accept only access tokens issued for its own application ID, and check the
  permissions (scopes or app roles) the operation needs.
- Treat refresh tokens and token caches as secrets.
- For enterprise-wide decisions (Conditional Access, B2B guests, external customers) use
  `enterprise-identity-access`.

## Sources

- https://learn.microsoft.com/entra/identity-platform/v2-protocols
- https://learn.microsoft.com/security/zero-trust/zero-trust-overview
- https://learn.microsoft.com/entra/workload-id/workload-identity-federation-create-trust
