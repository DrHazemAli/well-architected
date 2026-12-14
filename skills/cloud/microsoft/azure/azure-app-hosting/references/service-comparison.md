# Azure compute service comparison

Values below come from the Azure Architecture Center comparison and the service pages listed at
the end. Limits change; confirm on the live page before sizing.

## Decision tree summary

Microsoft's decision tree starts with **migrate or build new**:

- **Migrate:** if the app can be rehosted without code changes, the candidates are Azure Virtual
  Machines or Azure VMware Solution; cloud-optimized apps can go to App Service.
- **Build new:** questions about full control (VMs), HPC (Batch), event-driven (Functions),
  managed web hosting (App Service) and orchestration (Container Apps, AKS, Red Hat OpenShift,
  Container Instances) lead to a candidate.

The result is a starting point. Microsoft notes that multi-service solutions are common when a
workload has distinct components.

## Core characteristics

| Service | Minimum nodes | State | Web hosting | App update method | Operational overhead |
|---------|---------------|-------|-------------|-------------------|----------------------|
| Virtual Machines | 1 (higher SLA with ≥2) | Stateless or stateful | Agnostic | No built-in support | High |
| App Service | 1 | Stateless | Built-in | Deployment slots | Low |
| Azure Functions | Serverless (Consumption/Flex); plan VMs on App Service plan | Stateless, or stateful with Durable Functions | Not applicable | Deployment slots (not Flex Consumption) | Very low |
| AKS | Production: 6 (3 system + 3 per user pool) | Stateless or stateful | Agnostic | Rolling update | High |
| Container Apps | Serverless | Stateless or stateful | Agnostic | Revision management | Low |
| Container Instances | No dedicated nodes | Stateless | Agnostic | Not applicable | Very low |

## Networking

| Service | VNet integration | Hybrid connectivity |
|---------|------------------|---------------------|
| App Service | Supported (Basic tier or higher, or App Service Environment) | Hybrid Connections |
| Azure Functions | Supported (same tier requirement as App Service) | Requires App Service plan, Premium or Flex Consumption |
| AKS, Container Apps, Container Instances, VMs | Supported | Supported |

## Scalability

| Service | Autoscaling | Load balancer | Scale limit (from the comparison page) |
|---------|-------------|---------------|-----------------------------------------|
| Virtual Machines | Virtual machine scale sets | Azure Load Balancer | 1,000 nodes per scale set (platform image), 600 (custom image) |
| App Service | Built-in | Integrated | 30 instances per Premium v2/v3/v4 plan; 100 per Isolated v2 plan (more on request); 200 per App Service Environment v3 |
| Azure Functions | Built-in | Integrated | Flex Consumption up to 1,000 instances per function group; Premium up to 100 per plan |
| AKS | Pod autoscaling and cluster autoscaler | Load Balancer or Application Gateway | 5,000 nodes (Standard or Premium tier) |
| Container Apps | Scaling rules | Integrated | 1,000 replicas per revision; 15 environments per region |
| Container Instances | Not supported | No built-in support | 100 container groups per subscription (default) |

All of these are **regional**. Multi-region designs need an external router (Front Door or
Traffic Manager) and your own data replication.

## Azure Functions hosting plans

| Attribute | Flex Consumption | Premium | Dedicated | Container Apps | Consumption (legacy) |
|-----------|------------------|---------|-----------|----------------|----------------------|
| Recommended for | New serverless apps, VNet access, variable load | Continuous load, more CPU/memory, custom Linux image | Long-running work, predictable billing, shared plan | Custom container, GPUs, no Kubernetes overhead | Windows-only dependencies |
| Inbound private endpoint | Yes | Yes | Yes | No (service endpoints only) | No |
| Outbound VNet integration | Yes | Yes | Yes | Yes | No |
| Max instances | 1,000 per function group | 100 (Windows); 20–100 (Linux) | 10–30 (100 with ASE) | Default 10, up to 1,000 | 200 (Windows) |
| Default / max timeout (min) | 30 / unbounded | 30 / unbounded | 30 / unbounded (Always On) | 30 / unbounded | 5 / 10 |
| Cold start | Reduced; always-ready instances optional | Always-ready instances | Not an issue | None with min replicas ≥1 | Possible |
| Deployment slots | Not supported (use rolling updates) | 3 including production | 1–20 | Use revisions | 2 including production |
| Zone redundancy | Yes (≥2 always-ready per group; ZRS host storage) | Yes, at plan creation only (min 2; ZRS storage) | Yes, on the plan | See Container Apps | No |

Microsoft's guidance: "For new serverless function apps, use the Flex Consumption plan." The
Linux Consumption option is retiring on 30 September 2028, and v3 runtime apps on Linux
Consumption stop running after 30 September 2026.

## When to choose each container service (Microsoft's guidance)

- **Container Apps** — general-purpose containers and microservices; service discovery, traffic
  splitting, scale to zero, event-driven scaling, jobs; no direct Kubernetes API. Microsoft notes
  many teams start here.
- **App Service** — web apps and web APIs, deployed as code or containers.
- **Container Instances** — a less opinionated building block; no built-in scale, load balancing
  or certificates.
- **AKS** — when you need the Kubernetes API or any Kubernetes workload. AKS Standard leaves
  cluster operations to you; AKS Automatic has Azure manage common operational tasks.
- **Azure Functions** — FaaS-style event-driven functions.
- **Azure Red Hat OpenShift** — teams already on OpenShift.

## AKS recommendations (Well-Architected service guide)

- Spread node pools across availability zones; consider multiple regions for critical workloads.
- System node pool: at least 3 nodes (with at least 4 vCPU and 4 GB memory); user pools at least 2 nodes.
- Use the Standard tier with uptime SLA for production.
- Azure CNI Overlay as the default network plugin; avoid Kubenet for new clusters.
- Pod Disruption Budgets and planned maintenance windows for upgrades.
- Microsoft Entra ID integration with Kubernetes RBAC; disable local accounts.
- Microsoft Entra Workload ID for pod access to Azure resources; authenticate to ACR with Entra ID.
- Private cluster, or API server authorized IP ranges for public clusters.
- Defender for Containers, Azure Policy (deployment safeguards), network policy (Azure CNI
  Powered by Cilium).
- Cluster autoscaler or node auto-provisioning; HPA and KEDA for pods.

## Sources

- [Compute decision tree](https://learn.microsoft.com/azure/architecture/guide/technology-choices/compute-decision-tree)
- [Compute comparison](https://learn.microsoft.com/azure/architecture/guide/technology-choices/compute-comparison)
- [Azure Functions hosting options](https://learn.microsoft.com/azure/azure-functions/functions-scale)
- [Reliability in Azure Functions](https://learn.microsoft.com/azure/reliability/reliability-functions)
- [Functions deployment slots](https://learn.microsoft.com/azure/azure-functions/functions-deployment-slots)
- [Comparing Container Apps with other options](https://learn.microsoft.com/azure/container-apps/compare-options)
- [Well-Architected service guide: AKS](https://learn.microsoft.com/azure/well-architected/service-guides/azure-kubernetes-service)
