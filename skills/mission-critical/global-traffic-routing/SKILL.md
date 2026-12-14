---
name: global-traffic-routing
description: >-
  Designs the global entry point of multi-region, mission-critical workloads: choosing a global
  load balancer, health probes wired to stamp health, failover and traffic-shifting behaviour,
  WAF and DDoS protection at the edge, locking origins to the edge, DNS design, and optional
  redundant routing, with Azure Front Door and Azure Traffic Manager examples. Use when the user
  asks how to route users across regions, configure Front Door or Traffic Manager, tune health
  probes, fail over between stamps or regions, protect origins, or remove the global entry point
  as a single point of failure.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, global routing, azure front door, traffic manager, health probes, failover, waf, ddos, dns"
---

# Global Traffic Routing

The global entry point decides which stamp serves each user and takes unhealthy stamps out of
rotation. It is also a global resource on every request path, so its availability caps the
composite SLO of the whole workload. Good looks like this: one entry point for HTTP traffic that
terminates TLS close to users, applies WAF and DDoS protection, probes a health endpoint per stamp
that reflects the stamp's real ability to serve, spreads load across healthy stamps, can shift
weights for releases, and reaches origins that accept traffic only from the edge.

## When to use

- Choosing and configuring a global load balancer for a multi-region or multi-stamp workload.
- Designing health probes and failover behaviour between stamps or regions.
- Placing WAF and DDoS protection and locking origins down.
- Designing DNS for the workload's public names.
- Deciding whether to add a redundant routing path.

## When not to use

- In-region load balancing, ingress controllers and service mesh: use `cloud-platforms`,
  `azure-app-hosting` or `backend`.
- Network topology, hub-and-spoke and private connectivity: use `azure-landing-zones`.
- Defining what "healthy" means: use `health-modeling` (this skill consumes it).
- WAF rule design and application security in depth: use `security-practices` and
  `azure-identity-security`.

## Core principles

1. **One global entry for HTTP(S).** Terminate close to users, protect at the edge, route to the
   best healthy stamp.
2. **Probe the stamp, not the server.** The probed endpoint reports whether the stamp can serve
   its critical flows, including its stamp-local dependencies.
3. **Active-active by default.** Spread traffic across healthy stamps; failover is just the router
   no longer choosing an unhealthy origin.
4. **No session affinity.** Stamps are stateless and interchangeable.
5. **Origins accept traffic only from the edge.** Otherwise WAF and DDoS protection can be bypassed.
6. **The router is a single point of failure.** Accept it explicitly against the composite SLO, or
   add redundant routing only if the target demands it and the team can operate it.
7. **Routing changes are deployments.** Origins, weights and WAF policy live in IaC and change
   through the pipeline; failover scripts do not depend on the portal.

## Workflow

### 1. Gather requirements

Protocols (HTTP(S) only, or also TCP/UDP), client locations, latency targets, stamps and regions,
caching needs, private origins, certificate ownership, compliance (WAF, DDoS), and the
composite SLO from `mission-critical-architecture`.

### 2. Choose the router

| Need | Choice |
|------|--------|
| HTTP(S) with WAF, caching, TLS at the edge | Azure Front Door (Premium if origins must be private via Private Link) |
| Non-HTTP protocols, or DNS-level steering | Azure Traffic Manager |
| HTTP(S) and the global router's SLA is not enough | Front Door plus a redundant path through Traffic Manager (see references) |

### 3. Design origins and probes

One origin per stamp, grouped by origin group per API or application. Probe a dedicated stamp
readiness endpoint (see `health-modeling`). Tune interval, sample size and required successes for
detection speed versus probe load. See [references/front-door-design.md](references/front-door-design.md).

### 4. Choose routing behaviour

Equal priority for active-active stamps; latency sensitivity to keep users near; weights for
release shifts (see `zero-downtime-deployment`). Priority only for deliberate active-passive.

### 5. Secure the path

WAF in one place (prefer Front Door WAF), in Prevention mode; DDoS Network Protection for public
endpoints in application virtual networks; origin lockdown (Private Link, or service tag plus `X-Azure-FDID` header check).
See [references/edge-security-and-origin-lockdown.md](references/edge-security-and-origin-lockdown.md).

### 6. Design DNS and certificates

Apex and subdomain records (Azure DNS alias records where needed), TTLs, certificate ownership and
renewal. Microsoft recommends Front Door managed certificates in the standard design, but your own
certificates when you add a redundant routing path.

### 7. Decide on redundant routing

Only if the composite SLO requires it and the team can operate two WAF configurations and test the
switch. See [references/redundant-routing.md](references/redundant-routing.md) and
[assets/routing-failover-runbook.md](assets/routing-failover-runbook.md).

### 8. Observe

Send router access, WAF and health probe logs to the global Log Analytics workspace; alert on
origin health changes and on the share of traffic per stamp.

## Decision guide

| Question | Option A | Option B | Choose A when |
|----------|----------|----------|---------------|
| Front Door tier | Standard | Premium | Origins can stay public behind lockdown; Premium is required for Private Link origins (compare other features on the current tier page) |
| Origin connectivity | Public origin with lockdown | Private Link origin | Public is acceptable and simpler; Premium and Private Link when origins must not be public |
| Distribution | Latency-based, equal priority | Priority (active-passive) | Every stamp is sized to serve; choose B only for a deliberate standby |
| Probe method | HEAD | GET | Endpoint signals health by status code only (lower cost); GET when the body matters |
| Probe interval | Short | Long | Fast detection matters more than probe load on origins |
| Redundant routing | No (accept router SLA) | Yes (Traffic Manager + alternative path) | Composite target is met without it, or the team cannot operate two paths |
| Traffic Manager monitoring | On | Off with external monitoring | On for normal DNS routing; off for the outer profile of a redundant-routing design |

## Patterns and anti-patterns

| Do | Avoid |
|----|-------|
| Probe a stamp readiness endpoint that checks stamp-local dependencies | Probing `/` or a static file |
| Exclude global dependencies from the stamp probe | Probes that fail every stamp when a shared service blips (all-unhealthy means round robin) |
| Equal priority, latency sensitivity, weights for releases | Priority-based "primary region" without a reason |
| Origin lockdown with Private Link or service tag plus header check | Service tag only (other customers share the IP ranges) |
| WAF in Prevention mode in one place; short detection-mode tuning in non-production | WAF left in Detection mode without an accepted risk |
| IaC for origins, routes, WAF policy | Portal edits during incidents |
| Failover scripts runnable without the portal | Runbooks that start with "open the portal" |

## Checklist

- [ ] Router choice recorded with its SLA and its effect on the composite SLO.
- [ ] One origin per stamp; origin groups per application or API.
- [ ] Probe path is the stamp readiness endpoint; probe settings documented with detection time.
- [ ] All stamps active at equal priority unless standby is deliberate; latency sensitivity set.
- [ ] Session affinity disabled.
- [ ] Pipeline can change weights and enable or disable origins.
- [ ] WAF policy attached in one place, in Prevention mode; managed by IaC.
- [ ] Origins reject traffic that did not come through the edge (tested from another profile).
- [ ] DDoS Network Protection on application virtual networks with public endpoints.
- [ ] Certificates owned, monitored for expiry and renewed automatically where possible.
- [ ] Router, WAF and probe logs flow to the global workspace; origin-health alerts exist.
- [ ] Redundant routing decision recorded; if adopted, the switch is automated and tested.

## Sharp edges

- **All origins unhealthy means round robin.** Front Door sends traffic to every origin when all
  probes fail. A probe that depends on a shared global service turns a dependency blip into
  global chaos. Keep global dependencies out of stamp probes.
- **Only 200 OK is healthy** for Front Door probes. A probe endpoint that returns 204 or a redirect
  marks the origin down.
- **Probe load is large.** Each edge location probes each origin; at a 30-second interval the
  volume is roughly twice the number of edge locations per minute per origin. Use HEAD and keep the
  endpoint cheap (cache deep checks briefly).
- **Default latency sensitivity is 0 ms.** Weights then apply only to origins with equal latency.
  Set additional latency if you rely on weights.
- **Weights skew at low traffic.** Front Door cannot guarantee weights at very low request rates.
- **Service tag alone is not lockdown.** Other Front Door customers use the same IP ranges; check
  the `X-Azure-FDID` header too.
- **Redundant routing can reduce reliability** if poorly implemented: two WAFs without exact
  parity, more certificates, longer DNS chains, and a switch that is rarely tested.
- **DNS caches decide failover speed** for DNS-based routing; clients and resolvers honour TTLs
  imperfectly.
- **Front Door (classic) is retiring** (31 March 2027 per Microsoft). Use Standard or Premium.

## Related skills

- `mission-critical-architecture` — composite SLO and stamp design.
- `health-modeling` — the readiness endpoint and health states probes consume.
- `zero-downtime-deployment` — weight-based release shifts.
- `resilience-testing` — testing stamp removal and routing failover.
- `mission-critical-operations` — runbooks, certificate rotation.
- `azure-landing-zones`, `security-practices`, `azure-identity-security`.

## Reference files

| File | Read it when |
|------|--------------|
| [references/front-door-design.md](references/front-door-design.md) | You configure origins, probes and routing on Azure Front Door, including Bicep and CLI |
| [references/edge-security-and-origin-lockdown.md](references/edge-security-and-origin-lockdown.md) | You place WAF and DDoS protection and lock origins to the edge |
| [references/redundant-routing.md](references/redundant-routing.md) | You consider Traffic Manager, DNS design or a second routing path |
| [assets/routing-failover-runbook.md](assets/routing-failover-runbook.md) | You write the runbook for stamp removal and router failover |

## Sources

- [Networking and connectivity for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-networking-connectivity) — global routing choices, health endpoint per stamp, WAF, DDoS, origin lockdown.
- [Azure Front Door health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes) — protocols, HEAD default, 200 OK rule, sample settings, all-unhealthy behaviour, probe volume.
- [Traffic routing methods to origin](https://learn.microsoft.com/en-us/azure/frontdoor/routing-methods) — evaluation order, priority, latency sensitivity, weights, session affinity.
- [Secure traffic to Azure Front Door origins](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security) — Private Link, service tag, X-Azure-FDID.
- [Global routing redundancy for mission-critical web applications](https://learn.microsoft.com/en-us/azure/architecture/guide/networking/global-web-applications/overview) — when and how to add a redundant path.
- [Mission-critical global HTTP ingress](https://learn.microsoft.com/en-us/azure/architecture/guide/networking/global-web-applications/mission-critical-global-http-ingress) — Traffic Manager plus Application Gateway design.
- [Traffic Manager endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring) — probe settings, always serve, degraded endpoints.
- [Microsoft.Cdn profiles/originGroups template reference](https://learn.microsoft.com/en-us/azure/templates/microsoft.cdn/profiles/origingroups) and [origins](https://learn.microsoft.com/en-us/azure/templates/microsoft.cdn/profiles/origingroups/origins) — Bicep properties.
- [az afd origin](https://learn.microsoft.com/en-us/cli/azure/afd/origin) — CLI for weights, priority and enabled state.
