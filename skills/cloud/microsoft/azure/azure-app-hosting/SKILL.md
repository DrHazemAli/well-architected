---
name: azure-app-hosting
description: >-
  Chooses and configures Azure application hosting: App Service, Azure Container Apps, AKS, Azure
  Functions (Flex Consumption, Premium, Dedicated), Static Web Apps, Container Instances and VMs,
  following Microsoft's compute decision tree. Covers scaling, deployment slots and revisions,
  VNet integration, private endpoints, zone redundancy and common mistakes. Use when the user asks
  where to host an app on Azure, App Service vs Container Apps vs AKS, Functions plans, slots,
  revisions or zone-redundant hosting.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, app-service, container-apps, aks, azure-functions, static-web-apps, compute, hosting, zone-redundancy"
---

# Azure Application Hosting

Microsoft's guidance is to pick the most managed service that meets your requirements, because
operational overhead rises steeply from serverless to PaaS to Kubernetes to VMs. The Azure
Architecture Center compute decision tree gives a starting candidate, which you then check
against requirements for networking, scaling, deployment, team skills, cost and multi-region
needs. A good hosting design names the service and plan, the minimum instance count, the zone
configuration, how new versions are released and rolled back, and how traffic reaches the app
privately where required.

## When to use

- "Where should I host this API/web app/worker/background job on Azure?"
- Comparing App Service, Container Apps, AKS, Functions, Static Web Apps, Container Instances, VMs.
- Choosing an Azure Functions hosting plan.
- Configuring deployment slots, Container Apps revisions, autoscale, VNet integration or zone
  redundancy.
- Reviewing a hosting setup for production readiness.

## When not to use

- Full workload review across all pillars: use `azure-well-architected`.
- Database or cache choice: use `azure-data-services`.
- Managed identity, Key Vault and private endpoint design in depth: use `azure-identity-security`.
- Messaging between services (Service Bus, Event Grid): use `azure-messaging-integration`.
- Kubernetes manifests and generic container practice: use `devops-cicd` and `backend`.
- Multi-region active-active design: use `mission-critical-architecture` and `global-traffic-routing`.

## Core principles

1. **Most managed service that fits.** Microsoft's comparison lists operational overhead as very
   low (Functions, Container Instances), low (App Service, Container Apps) and high (AKS, VMs).
2. **Every hosting service is regional.** For multi-region you need an external router such as
   Azure Front Door or Traffic Manager and your own data replication.
3. **Zones first, then regions.** Enable zone redundancy where supported and run at least two
   instances/replicas before considering a second region.
4. **Release safely.** Use deployment slots (App Service, Functions) or revisions (Container Apps)
   or rolling updates with disruption budgets (AKS) for every production release.
5. **No secrets in config.** Use managed identities and Key Vault references (`azure-identity-security`).

## Workflow

### 1. Ask

- What is it? Web app, API, background worker, event processor, scheduled job, static front end.
- Is it already containerized? Does the team know Kubernetes?
- Traffic pattern: steady, spiky, idle for long periods (scale to zero useful?).
- Execution time per request or job; long-running work?
- Networking: must it be private (no public endpoint)? Does it call private resources?
- Availability target and RTO/RPO; single or multi-region.
- Special needs: GPUs, Windows-only dependencies, custom OS packages, Dapr, sidecars, WebSockets.
- Existing platform constraints from the landing zone (allowed services, policies).

### 2. Pick a candidate with the decision guide below

Start from the table, then confirm against the comparison data in
[references/service-comparison.md](references/service-comparison.md).

### 3. Configure for production

For the chosen service, decide and write down:

| Concern | App Service | Container Apps | Functions | AKS |
|---------|-------------|----------------|-----------|-----|
| Plan/SKU | Premium v3 (or v4) for production | Workload profiles environment | Flex Consumption by default | Standard tier (uptime SLA) |
| Zones | Plan `zoneRedundant: true`, ≥2 instances | Environment `zoneRedundant: true` at creation, ≥2 replicas | Flex Consumption, Premium, Dedicated (not legacy Consumption); host storage must be ZRS | Node pools across zones |
| Scale | Autoscale rules with min/max | Scale rules, min/max replicas | Event-driven per plan | HPA/KEDA + cluster autoscaler |
| Release | Slots + swap | Revisions (single, multiple, labels) | Slots (Premium, Dedicated, Consumption); rolling updates on Flex Consumption | Rolling update + PDBs |
| Health | Health check path | Startup and readiness probes (gate revision traffic) | Monitor executions and failures | Liveness/readiness probes |
| Network in | Private endpoint, access restrictions | Internal environment (`vnetConfiguration.internal`) | Private endpoint (Flex, Premium, Dedicated) | Private cluster / internal LB |
| Network out | VNet integration | Environment in your VNet | VNet integration (Flex, Premium, Dedicated) | Azure CNI (Overlay by default) |
| Identity | Managed identity per app | Managed identity per app | Managed identity | Microsoft Entra Workload ID |

### 4. Produce

- A one-paragraph hosting decision with the rejected alternatives and why.
- IaC for the plan/environment with zone redundancy and scaling set (see snippets below).
- A release procedure (slot swap or revision traffic shift) and rollback steps.
- A short list of follow-ups for identity, data and observability.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| You build a web app or web API and want the simplest managed host (code or container) | **App Service** | Built-in web hosting, slots, autoscale, low overhead |
| You run containerized microservices, APIs, workers or jobs and don't need the Kubernetes API | **Azure Container Apps** | Serverless containers with revisions, traffic splitting, scale to zero, event-driven scale, jobs |
| You need direct Kubernetes API access, custom operators, or any Kubernetes workload | **AKS** (consider AKS Automatic for less cluster management) | Full control, highest overhead |
| You write event-driven functions (queues, timers, Event Grid, HTTP) | **Azure Functions, Flex Consumption plan** | Microsoft's default for new serverless function apps |
| Functions must run continuously, need more CPU/memory, or a custom Linux image | Functions **Premium** plan | Always-ready workers, unbounded duration |
| Functions should share an existing App Service plan or need fully predictable billing | Functions **Dedicated** (App Service) plan | Runs on the plan's VMs |
| Functions need a custom container, GPUs, or must live next to other container apps | Functions on **Container Apps** | Container-native functions hosting |
| Functions depend on Windows-only components (full .NET Framework) | Legacy **Consumption** plan (Windows) | Flex Consumption is Linux-only; Consumption is the legacy plan |
| You host a static front end (SPA/SSG) with a small API | **Static Web Apps** | Static hosting with built-in managed Functions APIs; bring-your-own backends need the Standard plan |
| You need a single container or a short-lived task with no orchestration | **Container Instances** | No cluster; no built-in scale or load balancing |
| The team already runs OpenShift | **Azure Red Hat OpenShift** | Jointly supported by Red Hat and Microsoft |
| You lift and shift and need full OS control | **Virtual Machines** (scale sets) | Most control, highest overhead |
| Large-scale parallel or HPC batch | **Azure Batch** | Managed job scheduling on pools |

## Patterns and anti-patterns

Zone-redundant App Service plan (Bicep, `Microsoft.Web/serverfarms@2025-03-01`):

```bicep
param location string = resourceGroup().location

resource plan 'Microsoft.Web/serverfarms@2025-03-01' = {
  name: 'asp-orders-prod'
  location: location
  kind: 'linux'
  sku: {
    name: 'P1v3'
    capacity: 3            // zone redundancy needs at least 2; 3 spreads across 3 zones where available
  }
  properties: {
    reserved: true         // Linux plan
    zoneRedundant: true
  }
}
```

Equivalent CLI: `az appservice plan create -g <rg> -n <plan> --sku P1V3 --is-linux --zone-redundant --number-of-workers 3`.

Internal, zone-redundant Container Apps environment (Bicep, `Microsoft.App/managedEnvironments@2026-07-01`):

```bicep
param location string = resourceGroup().location
param infrastructureSubnetId string   // dedicated subnet, /27 or larger, delegated to Microsoft.App/environments

resource env 'Microsoft.App/managedEnvironments@2026-07-01' = {
  name: 'cae-orders-prod'
  location: location
  properties: {
    zoneRedundant: true    // set at creation; cannot be changed later
    vnetConfiguration: {
      infrastructureSubnetId: infrastructureSubnetId
      internal: true       // no public IP; reachable only inside the VNet
    }
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
  }
}
```

Slot release with swap (CLI):

```bash
az webapp deployment slot create --name <app> --resource-group <rg> --slot staging
# deploy to the staging slot, run smoke tests against it, then:
az webapp deployment slot swap -g <rg> -n <app> --slot staging --target-slot production
```

```text
✅ Health check path that verifies critical dependencies; ARR affinity off; session state external.
❌ In-memory session state with ARR affinity on; instances cannot be replaced or balanced.
```

```text
✅ Container Apps environment created zone-redundant in a VNet on day one.
❌ Plan to "turn on zones later" for Container Apps: it is a creation-time setting; you must
   create a new environment and redeploy.
```

```text
✅ Managed identity granted to each slot separately (identities are not swapped).
❌ Assuming the staging slot inherits production's identity permissions after a swap.
```

## Checklist

- [ ] Service and plan chosen with the decision guide; rejected options recorded
- [ ] Production tier supports the features needed (slots, VNet integration, zones)
- [ ] Zone redundancy enabled where supported, with ≥2 instances/replicas
- [ ] Autoscale min/max set from capacity planning; scale-in rules defined
- [ ] Health checks or probes configured and testing real dependencies
- [ ] Release uses slots, revisions or rolling updates; rollback steps written
- [ ] Inbound access private (private endpoint/internal) or fronted by a WAF, as required
- [ ] Outbound traffic to private resources goes through VNet integration
- [ ] Managed identity per app; no secrets in app settings or images
- [ ] HTTPS only, TLS 1.2+, FTP/basic auth and remote debugging disabled (App Service)
- [ ] Multi-region need assessed; if needed, external router and data replication designed
- [ ] Functions apps on the Linux Consumption plan have a migration plan to Flex Consumption

## Sharp edges

- **App Service plan zone redundancy and capacity** — the platform enforces a minimum of two
  instances and charges for them; per-app scaling of 1 gives no second-zone replica. The plan's
  scale unit must support zones; if not, create a new plan in a new resource group.
- **Container Apps zone redundancy is creation-only** and needs a VNet. Subnet: /27 or larger for
  workload profiles environments (/23 for legacy consumption-only), delegated to
  `Microsoft.App/environments` for workload profiles.
- **Slot swap side effects** — swaps restart instances; former production instances recycle at
  the end, abandoning long-running operations. Settings such as custom domains, scale settings,
  managed identities and VNet integration stay with the slot.
- **Auto swap** is not supported on Linux web apps or Web App for Containers.
- **Swap with preview** is not supported when App Service authentication is enabled on either slot.
- **Functions Linux Consumption** — Microsoft has announced retirement of the Linux Consumption
  option (30 September 2028) and the end of v3 runtime apps on it; migrate to Flex Consumption.
- **Static Web Apps APIs** — `/api` route prefix only, HTTP only (no WebSockets), 45-second
  request limit, no network-isolated backends; BYO backends need the Standard plan.
- **Functions zone redundancy** — legacy Consumption has none. Flex Consumption keeps at least two
  always-ready instances per function group when zone-redundant (so it no longer scales to zero);
  Premium needs a minimum of two and can only be made zone-redundant at plan creation; both need a
  ZRS host storage account.
- **Flex Consumption has no deployment slots** — use its rolling update strategy instead.
- **Container Instances** has no built-in autoscale or load balancing; don't use it as a web tier.
- **AKS** — Kubenet is not recommended for new clusters; isolate system pods on a system node
  pool; set Pod Disruption Budgets so upgrades don't take all replicas down.

## Related skills

- `azure-well-architected` — review the full workload against the pillars.
- `azure-identity-security` — managed identities, Key Vault references, private endpoints.
- `azure-data-services` — data stores the app depends on.
- `azure-observability` — Application Insights, health models, alerts.
- `azure-iac-bicep` — modules and pipelines for the snippets above.
- `zero-downtime-deployment`, `global-traffic-routing` — advanced release and multi-region routing.

## Reference files

| File | Read it when |
|------|--------------|
| [references/service-comparison.md](references/service-comparison.md) | You need the comparison data, Functions plan details or AKS guidance |
| [references/deployment-and-networking.md](references/deployment-and-networking.md) | Configuring slots, revisions, VNet integration, private endpoints, Key Vault references |

## Sources

- [Choose an Azure compute service (decision tree)](https://learn.microsoft.com/azure/architecture/guide/technology-choices/compute-decision-tree) — decision tree and hosting models.
- [Compare Azure compute services](https://learn.microsoft.com/azure/architecture/guide/technology-choices/compute-comparison) — comparison tables.
- [Comparing Container Apps with other Azure container options](https://learn.microsoft.com/azure/container-apps/compare-options) — when to use each container service.
- [Azure Functions hosting options](https://learn.microsoft.com/azure/azure-functions/functions-scale) — plans, limits, retirement notes.
- [Reliability in Azure App Service](https://learn.microsoft.com/azure/reliability/reliability-app-service) and [Configure zone redundancy](https://learn.microsoft.com/azure/app-service/configure-zone-redundancy) — zone requirements.
- [Reliability in Azure Container Apps](https://learn.microsoft.com/azure/reliability/reliability-azure-container-apps) — zone redundancy, multi-region.
- [Reliability in Azure Functions](https://learn.microsoft.com/azure/reliability/reliability-functions) and [Functions deployment slots](https://learn.microsoft.com/azure/azure-functions/functions-deployment-slots) — zone support and slots per plan.
- [Set up staging environments in App Service](https://learn.microsoft.com/azure/app-service/deploy-staging-slots) — slot behavior.
- [Container Apps revisions](https://learn.microsoft.com/azure/container-apps/revisions) — revision modes and labels.
- [Static Web Apps API support](https://learn.microsoft.com/azure/static-web-apps/apis-overview) — backends and constraints.
- [Well-Architected service guide: App Service](https://learn.microsoft.com/azure/well-architected/service-guides/app-service-web-apps) and [AKS](https://learn.microsoft.com/azure/well-architected/service-guides/azure-kubernetes-service) — pillar recommendations.
- Template references: [Microsoft.Web/serverfarms](https://learn.microsoft.com/azure/templates/microsoft.web/serverfarms), [Microsoft.App/managedEnvironments](https://learn.microsoft.com/azure/templates/microsoft.app/managedenvironments); CLI: [az appservice plan](https://learn.microsoft.com/cli/azure/appservice/plan), [az webapp deployment slot](https://learn.microsoft.com/cli/azure/webapp/deployment/slot).
