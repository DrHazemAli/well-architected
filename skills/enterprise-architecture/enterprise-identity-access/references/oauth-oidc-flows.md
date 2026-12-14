# OAuth 2.x and OpenID Connect flows

## Vocabulary in one table

| Term | Meaning |
|------|---------|
| OpenID Connect (OIDC) | Identity layer on OAuth 2.0: the client learns *who* signed in via an ID token |
| OAuth 2.x | Delegated authorization: the client obtains an access token to call an API |
| ID token | Signed JWT for the **client**, with claims about the authentication (`iss`, `sub`, `aud`, `exp`, `iat`, `nonce`) |
| Access token | Credential for the **resource server (API)**; clients treat it as opaque |
| Refresh token | Lets a client get new access tokens without user interaction |
| Public client | Cannot keep a secret (SPA, mobile, desktop) |
| Confidential client | Can authenticate to the token endpoint (server-side web app, daemon, BFF) |
| PKCE | Proof Key for Code Exchange (RFC 7636): binds the authorization code to the client instance |

## Current best practice (RFC 9700, January 2025)

- Authorization servers MUST use exact string matching for redirect URIs (the port of native
  loopback redirects may vary).
- Public clients MUST use PKCE; confidential clients are recommended to use it too. Use the `S256`
  challenge method. Authorization servers MUST support PKCE and mitigate PKCE downgrade.
- Clients SHOULD NOT use the implicit grant (`response_type=token`); use the code flow.
- The resource owner password credentials grant MUST NOT be used.
- Prevent CSRF with PKCE, the OIDC `nonce`, or a one-time `state` value.
- Clients that use more than one authorization server defend against mix-up attacks, for example
  with the `iss` authorization response parameter.
- Access tokens SHOULD be audience-restricted to one resource server; resource servers reject
  tokens not meant for them.
- Sender-constrain access tokens (mTLS or DPoP) where possible. Refresh tokens for public clients
  MUST be sender-constrained or use refresh token rotation.
- Prefer asymmetric client authentication (private key JWT or mTLS) over shared secrets.
- Do not open redirectors; serve authorization responses only over TLS.

OAuth 2.1 (`draft-ietf-oauth-v2-1`, still an Internet-Draft at the time of writing) folds these
into the core: PKCE required, implicit and password grants removed, exact redirect matching.

## Flow by application type

| App type | Flow | Client type | Notes |
|----------|------|-------------|-------|
| Server-rendered web app | Authorization code (+ PKCE) | Confidential | Session cookie for the browser; tokens server-side |
| SPA, business or sensitive data | BFF: authorization code at the backend | Confidential (backend) | Browser gets only an HttpOnly session cookie |
| SPA, no backend possible | Token-mediating backend, or authorization code + PKCE in browser | Public (browser) | Weakest option; short token lifetimes, refresh rotation, strict CSP |
| Native mobile / desktop | Authorization code + PKCE via system browser | Public | RFC 8252; claimed HTTPS redirect, private-use scheme or loopback |
| Input-constrained device / CLI | Device authorization grant | Public | User completes sign-in on another device |
| Daemon / background service | Client credentials | Confidential | Use a workload identity, not a secret |
| API calling an API as the user | On-behalf-of (Entra) / token exchange (RFC 8693) | Confidential | New token with the downstream audience |
| Workload outside the IdP's cloud | Client credentials with a federated assertion | Confidential | Workload identity federation |

### Browser-based applications (RFC 10017)

RFC 10017 (August 2026, BCP 212) describes three architectures:

1. **Backend for Frontend (BFF)** — a server-side component is the confidential OAuth client,
   keeps tokens in a cookie-based session and proxies API calls, adding the access token.
   The browser never sees a token. **Strongly recommended for business applications, sensitive
   applications and applications that handle personal data.**
2. **Token-mediating backend** — the backend runs the flow and keeps refresh tokens, but hands
   access tokens to the browser, which calls APIs directly. A fallback when a proxying BFF is not
   possible.
3. **Browser-based OAuth client** — the browser runs the whole flow and stores tokens. Exposed to
   all the attack scenarios the RFC describes.

BFF essentials:

- Session cookie: `HttpOnly`, `Secure`, `SameSite=Strict` or `Lax`, host-prefixed (`__Host-`).
- CSRF protection on state-changing BFF endpoints (SameSite plus a custom header or token).
- The BFF validates the session and forwards only to the APIs it knows; it is not an open proxy.

### Native apps (RFC 8252)

- MUST use an external user agent (system browser or in-app browser tab); MUST NOT use embedded
  web views for authorization.
- Redirect options: claimed `https` scheme (preferred where available), private-use URI scheme
  based on a reverse domain the app controls (`com.example.app:/oauth2redirect`), or loopback IP
  (`http://127.0.0.1:{port}/`), not `localhost`.
- MUST use PKCE. Secrets shipped in apps are not secret.

## Token validation at the API

An API must validate every access token before authorizing:

1. Signature, using the issuer's JWKS selected by the `kid` header; refresh keys periodically
   (Microsoft suggests checking about every 24 hours) and on an unknown `kid`.
2. `alg` is one of the expected asymmetric algorithms (never `none`).
3. `iss` equals the expected issuer (for multitenant Entra apps, validate the `tid` claim and the
   issuer pattern `https://login.microsoftonline.com/{tid}/v2.0`).
4. `aud` equals one of the API's own identifiers.
5. `exp` (and `nbf` if present) with small clock skew.
6. Then authorization: required scope (`scp`, delegated) or app role (`roles`, app-only or user
   roles) for the operation, plus resource-level checks.

Python example with PyJWT:

```python
import jwt
from jwt import PyJWKClient

TENANT_ID = "00000000-0000-0000-0000-000000000000"
ISSUER = f"https://login.microsoftonline.com/{TENANT_ID}/v2.0"
AUDIENCE = "api://orders-api"          # the API's App ID URI or client ID, per token version
JWKS_URL = f"https://login.microsoftonline.com/{TENANT_ID}/discovery/v2.0/keys"

_jwks = PyJWKClient(JWKS_URL)          # caches keys; reuse one instance per process

def validate(token: str, required_scope: str) -> dict:
    signing_key = _jwks.get_signing_key_from_jwt(token)
    claims = jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        audience=AUDIENCE,
        issuer=ISSUER,
        options={"require": ["exp", "iss", "aud", "sub"]},
        leeway=60,
    )
    scopes = claims.get("scp", "").split()
    if required_scope not in scopes:
        raise PermissionError("missing scope")
    return claims
```

Prefer your platform's maintained JWT bearer middleware or identity library (for .NET, Microsoft's docs point to the ASP.NET JWT
middleware and IdentityModel extensions) over hand-written validation; the steps above are
what it must do, so use them to review its configuration.

Clients must not parse or validate access tokens; Microsoft's guidance is that clients treat
them as opaque strings and use the token response's expiry and scope metadata instead.

## ID token validation at the client (OIDC Core)

- `iss` exactly matches the provider's issuer; `aud` contains the client's `client_id`.
- Signature valid with the provider's keys; `alg` as registered (RS256 by default).
- Current time before `exp`; `iat` not unreasonably old.
- `nonce` equals the value sent in the request (when sent).
- Identify the user by `iss` + `sub`, never by email (emails change and can be reassigned).

## Delegation chains

- **On-behalf-of (Entra)**: a web API exchanges the incoming user token for a token to a
  downstream API; the downstream audience and scopes are explicit; web APIs that do this need a
  token cache with custom serialization.
- **Token exchange (RFC 8693)**: standard grant for the same purpose. *Delegation* keeps both
  subject and actor (recorded in the `act` claim); *impersonation* makes the actor
  indistinguishable from the subject. Prefer delegation for auditability.
- Never forward the incoming access token to a different API.
