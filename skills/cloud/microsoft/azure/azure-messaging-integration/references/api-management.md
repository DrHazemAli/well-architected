# Azure API Management basics

API Management (APIM) is the governed front door for HTTP APIs: it authenticates, throttles,
transforms, versions and documents APIs, and routes calls to backends. This file covers the
decisions engineers most often get wrong. For AI-specific gateway policies (token limits,
token metrics, semantic caching), see `azure-ai-apps`.

## 1. Components

| Component | Role |
|-----------|------|
| Gateway (data plane, runtime) | Receives every client request and forwards it to the backend, applying policies |
| Management plane (control plane) | Where API providers configure APIs, products, policies and users |
| Developer portal | Generated, customizable site with API docs where developers sign up and get keys |

## 2. Products, subscriptions and groups

- A **product** bundles one or more APIs. Products are *open* (no key) or *protected*
  (subscription key required).
- **Subscription approval** is set per product: automatic or administrator approval.
- **Groups** control product visibility in the developer portal: Developers (signed-in),
  Guests (anonymous, read-only), custom groups, and external Microsoft Entra groups.
- **Workspaces** let teams manage their own APIs, products and subscriptions with Azure RBAC;
  depending on tier, workspace traffic flows through the managed gateway or dedicated
  workspace gateways.

Design guidance:

- Model products on *consumer tiers and contracts* (for example Partner-Standard,
  Partner-Premium, Internal), not on backend teams.
- Treat subscription keys as identification and quota keys, not as strong authentication.
  For user or service identity, validate OAuth tokens (see policies below).
- Keep one product per distinct rate-limit and terms-of-use contract.

## 3. Policies

Policies are XML statements executed in order on the request (`inbound`), the backend call
(`backend`), the response (`outbound`) and errors (`on-error`). Scopes: global, workspace,
product, API and operation. `<base />` pulls in the policy from the enclosing scope; leave it
in unless you deliberately want to override the parent.

**Validate a Microsoft Entra token and rate limit per caller**

```xml
<policies>
  <inbound>
    <base />
    <validate-azure-ad-token tenant-id="{{aad-tenant-id}}">
      <client-application-ids>
        <application-id>{{aad-client-application-id}}</application-id>
      </client-application-ids>
    </validate-azure-ad-token>
    <rate-limit-by-key calls="100" renewal-period="60"
                       counter-key="@(context.Subscription.Id)" />
  </inbound>
  <backend><base /></backend>
  <outbound><base /></outbound>
  <on-error><base /></on-error>
</policies>
```

`{{...}}` are named values; back secret named values with Key Vault. `rate-limit-by-key`
runs in the inbound section and is supported on classic, v2, self-hosted and workspace
gateways (check the policy page for Consumption support before relying on it).

**Call the backend with the gateway's managed identity (no keys)**

```xml
<authentication-managed-identity resource="https://cognitiveservices.azure.com"
    output-token-variable-name="managed-id-access-token" ignore-error="false" />
<set-header name="Authorization" exists-action="override">
  <value>@("Bearer " + (string)context.Variables["managed-id-access-token"])</value>
</set-header>
```

Replace the `resource` with the backend's Entra application ID URI or resource URI.

Policy design rules:

- Put security policies (token validation, IP filtering) at the broadest sensible scope and
  operation-specific transforms at the narrowest.
- Keep business logic out of policies; transformations should be about protocol and shape.
- Store policy XML in source control and deploy it with the API (Bicep, APIOps).

## 4. Versions and revisions

| | Versions | Revisions |
|--|----------|-----------|
| Purpose | Separate API versions with **breaking** changes | Safe **non-breaking** changes and testing |
| Caller impact | Caller chooses a version explicitly | Current revision serves callers; others are reachable for testing |
| Relationship | A version can have many revisions | Can exist without versions; you can create a version from a revision |

Versioning schemes (all versions in a version set share one scheme, fixed by the first
version added):

- **Path**: `https://{domain}/{apiName}/{version}/{operation}`
- **Header**: version in a header whose name you choose (for example `Api-Version`)
- **Query string**: `https://{domain}/{apiName}/{operation}?api-version=v1`

A **version set** groups the versions of one logical API. If you add versioning to an existing
unversioned API, APIM creates an `Original` version on the old URL so existing callers keep
working. A new API created with versioning from the start has no `Original`.

Guidance: pick one scheme across the organisation (path is the most visible and cache
friendly), use revisions plus a change log for non-breaking changes, and reserve new versions
for genuinely breaking contracts. Pair this with `api-design` for the contract itself.

## 5. Tiers and gateways

- **Classic tiers**: Developer, Basic, Standard, Premium.
- **v2 tiers**: Basic v2 (dev/test), Standard v2 and Premium v2 (production), with faster
  provisioning and scaling.
- **Consumption**: serverless gateway billed per execution.
- **Self-hosted gateway**: a Linux container, usually on Kubernetes (AKS or Azure Arc-enabled
  clusters), that keeps traffic close to on-premises or multicloud backends while managed
  from Azure.
- **Workspace gateways**: dedicated gateways for workspaces, depending on tier.

Check the current tier comparison on Microsoft Learn for network isolation, availability
zones, multi-region and SLA features before recommending a tier; these differ by tier and
change over time.

## 6. Operational checklist

- [ ] APIs, products, policies and named values are deployed from source control.
- [ ] Protected products require subscriptions; sensitive APIs also validate OAuth tokens.
- [ ] Backends are called with managed identity where the backend supports Entra ID.
- [ ] Rate limits and quotas exist per product or per caller key.
- [ ] A versioning scheme is chosen and documented; breaking changes create versions.
- [ ] Diagnostics flow to Application Insights / Log Analytics (see `azure-observability`).
- [ ] The tier meets the network isolation and availability requirements.
