# Edge security and origin lockdown

## WAF

Microsoft's mission-critical networking guidance:

- Apply WAF in a single place, globally with Front Door or regionally with Application Gateway,
  to simplify tuning and reduce cost; prioritise the Front Door WAF.
- Use Prevention mode. Detection mode only when Prevention's performance penalty is too high and
  the extra risk is understood and accepted.
- Every publicly exposed HTTP(S) endpoint has WAF in its ingress path.

Practice:

- Manage the WAF policy as code; review rule changes like application changes.
- Tune exclusions with real traffic in a non-production environment that receives realistic load
  before enabling new rules in production.
- Log WAF matches to the global workspace; alert on spikes in blocks per rule.
- If you add a redundant path, the second WAF must be configured and tuned separately; the two
  WAF products do not have exact feature parity.

## DDoS

- Front Door absorbs attacks at the edge for traffic that goes through it.
- Use Azure DDoS Network Protection for public endpoints hosted in each application virtual
  network (for example Application Gateway or other public IPs on an alternative path).
- Origin lockdown is part of DDoS defence: an origin reachable directly bypasses edge protection.

## Origin lockdown

| Origin type | Mechanism | Tier |
|-------------|-----------|------|
| App Service, Functions, Storage, internal load balancer with Private Link service | Private Link from Front Door; origin public access disabled | Premium |
| Storage and services supporting Entra authentication | Managed identity from Front Door to the origin | Standard, Premium |
| Public IP origins (ingress controllers, Application Gateway, VMs) | `AzureFrontDoor.Backend` service tag in NSGs or access restrictions **and** `X-Azure-FDID` header check | Standard, Premium |

Why both checks for public origins: the service tag proves the request came from Front Door's
infrastructure, which other customers share. The header proves it came through **your** profile.
Microsoft also notes Front Door's IP space changes regularly, so use the service tag rather than
hard-coded addresses, and allow the Azure platform addresses it lists for host health.

Example ingress rule (NGINX ingress annotation pattern, illustrative):

```yaml
# Reject requests that do not carry this Front Door profile's ID.
metadata:
  annotations:
    nginx.ingress.kubernetes.io/configuration-snippet: |
      if ($http_x_azure_fdid != "<front-door-id>") { return 403; }
```

Many teams prefer enforcing the header at a gateway or in a policy layer rather than per ingress
snippet (some ingress controllers disable configuration snippets by default). Whatever the
mechanism, test it: call the origin directly and through a different Front Door profile; both must
be rejected.

## Private networking

Mission-critical workloads should run in virtual networks and use private endpoints for platform
services wherever possible. Front Door Premium can reach origins through Private Link so stamps
need no public ingress at all. Plan for the private endpoint approval step in the stamp
deployment pipeline.

## Certificates

- Edge: Front Door managed certificates remove lifecycle work; with your own certificates (needed
  for redundant routing), automate renewal and alert before expiry (see
  `mission-critical-operations`).
- Origin: Front Door validates the origin certificate name when the check is enforced; keep stamp
  ingress certificates valid for the origin host header.
