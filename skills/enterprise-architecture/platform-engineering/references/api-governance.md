# API governance at scale

Deep reference for the `platform-engineering` skill. Covers how a platform governs many
APIs owned by many teams. For the design of a single API, use `api-design`.

## Two halves: design time and runtime

| Half | Questions | Typical mechanisms |
|------|-----------|--------------------|
| Design time | What APIs exist? Who owns them? Do they follow our style guide? Which are deprecated? | Inventory and catalog, metadata, linting in CI, breaking-change detection, review |
| Runtime | Who may call it? How fast? Is it healthy? | Gateway: authentication, rate limits, quotas, transformation, observability |

In Azure, Microsoft describes API Center as design-time governance and discovery, and API
Management as runtime governance and observability through a gateway. The two can be
linked so API Management APIs sync into the API Center inventory.

## Minimum governance model

1. **Inventory every API**, including internal, partner, unmanaged and in-development APIs.
2. **Required metadata** per API: owner team, lifecycle stage (design, development,
   production, deprecated, retired), audience (internal, partner, public), data
   classification, business capability, SLA, link to definition and docs.
3. **Style guide as code.** A linting ruleset (for example Spectral, extending
   `spectral:oas`) runs in the API's pipeline and in the inventory. Separate profiles for
   development and production APIs are possible in API Center.
4. **Breaking-change detection** on every definition change; a breaking change requires
   a new major version and a deprecation window.
5. **Runtime defaults** applied by the platform: authentication, rate limiting, logging
   with correlation IDs, standard error format.
6. **Lifecycle:** published deprecation policy, consumer notification, usage tracking so
   you know who still calls a deprecated version.

## Federated runtime ownership

API Management workspaces let decentralized teams manage and productize their own APIs
(each workspace has its own APIs, products and subscriptions, with access through Azure
RBAC), while a central API platform team runs the service infrastructure, monitoring,
policy enforcement and a unified developer portal. Policies can apply at global,
workspace, product, API or operation scope.

Rule of thumb: put organization-wide controls (authentication requirements, logging,
global rate limits) at global scope owned by the platform team; let teams own product,
API and operation policies.

## Where the gateway runs

A self-hosted gateway (a Linux container, commonly on Kubernetes) can run near APIs on
premises or in other clouds while management stays in one API Management service. Use it
to reduce latency or meet locality requirements; keep one control plane for policy.

## API products and subscriptions

API Management groups APIs into products that are open or protected (subscription key
required), with optional approval for subscriptions. Map products to audiences and
consumer onboarding, not to team boundaries.

## Governance metrics

- Percentage of APIs in the inventory with complete required metadata.
- Percentage of production APIs passing the style guide with zero errors.
- Number of breaking changes released without a major version (target: zero).
- Calls to deprecated versions over time.
- Time for a new consumer to discover an API and make a first successful call.

## Anti-patterns

- A review board that reads every OpenAPI file by hand: slow and inconsistent; automate
  the rules and review only exceptions.
- A gateway without an inventory: runtime control but no idea what exists or who owns it.
- One giant API product for everything: consumers get access they do not need.
- Style guide changes that break every existing API at once: version the ruleset and
  apply new rules to new APIs first.
