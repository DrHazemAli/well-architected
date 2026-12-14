# Azure landing zone design areas

CAF groups the design areas into **environment** areas (decide early) and **compliance** areas
(refine iteratively). Work through them in order. This file summarizes what each area decides and
the recommendations most often missed. Source pages are linked per area.

## Environment design areas

### Azure billing and Microsoft Entra tenant

Decide: number of tenants, enrollment or agreement type, billing scopes and who administers them.

- Most organizations have **one platform landing zone per Microsoft Entra tenant**. Every extra
  tenant duplicates the platform.
- Programmatic subscription creation (needed for automated vending) depends on the commercial
  agreement; subscription *configuration* can be automated regardless.

Page: [Azure billing and Microsoft Entra tenants](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/azure-billing-ad-tenant)

### Identity and access management

Decide: how users and workload identities authenticate, how access is granted, separation of
duties, and how hybrid identities synchronize with Microsoft Entra ID.

- Identity, networking and Azure Policy together form the isolation boundary between landing zones.
- The platform identity team owns Microsoft Entra ID, Microsoft Entra Domain Services and AD DS
  (if used); application teams own access to their own application components.
- Apply RBAC and least privilege on both platform and workload landing zones.
- Workload teams should manage their own resources with minimal platform-team involvement.
- Elevated access: use Microsoft Entra groups with PIM for groups; keep subscription owners few.
- Workload identities (service principals) cannot use PIM and therefore hold standing access;
  prefer managed identities to avoid secrets (see `azure-identity-security`).

Pages: [Identity and access management](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/identity-access),
[Landing zone identity](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/identity-access-landing-zones),
[Application identity](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/identity-access-application-access)

### Resource organization

Decide: management group hierarchy, subscription model, naming and tagging.

Recommended management groups and their purpose:

| Management group | Purpose |
|------------------|---------|
| Intermediate root | Parent of everything; avoids using the tenant root directly |
| Platform | Common platform policies and role assignments |
| Security | Security tooling subscription (SIEM such as Microsoft Sentinel) |
| Management | Monitoring subscription (Azure Monitor Logs workspace) |
| Connectivity | Networking subscription (Virtual WAN or hub VNets, Azure Firewall, private DNS zones) |
| Identity | Identity services (AD DS VMs or Microsoft Entra Domain Services) |
| Landing zones | Workload-agnostic policies for all workloads |
| Corp | Workloads that need corporate network connectivity through the hub |
| Online | Workloads needing direct internet access, or no VNet |
| Local | Hybrid workloads on Azure Local and the clusters themselves |
| Sandbox | Experimentation with looser policies, isolated from Corp and Online |
| Decommissioned | Cancelled landing zones; Azure deletes these subscriptions after 30–60 days |

Rules: keep three to four levels (platform maximum is six below the root), no environment or
region management groups without a regulatory need, set a default management group for new
subscriptions, require RBAC authorization for management group creation, and use tags instead of
deeper hierarchy for grouping.

Pages: [Resource organization](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/resource-org),
[Management groups](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/resource-org-management-groups)

### Network topology and connectivity

Decide: topology (hub-and-spoke or Virtual WAN), hybrid connectivity, IP addressing, DNS, and how
Corp and Online workloads connect.

- The Connectivity management group hosts the platform network resources.
- Corp workloads route through the connectivity hub; internal systems are not exposed directly to
  the internet and can be published through reverse proxies such as Application Gateway.
- Online workloads are isolated to reduce attack surface; they can optionally peer to Corp through
  the hub firewall.

See [network-topology.md](network-topology.md).

Page: [Network topology and connectivity](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/network-topology-and-connectivity)

## Compliance design areas

### Security

Decide: security baseline, threat protection (Microsoft Defender for Cloud plans), SIEM, key and
secret management, and security operations ownership.

Page: [Security](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/security)

### Management

CAF defines an **operations baseline** with three parts:

1. **Inventory and visibility** — environment-wide management tooling that scales with the estate.
2. **Operational compliance** — patching, configuration drift, resource optimization and sizing.
3. **Protect and recover** — platform-level backup and DR capabilities; capture RTO and RPO
   requirements early.

Workload-specific operations are out of scope here; they belong to the workload team and the
Well-Architected Framework (`azure-well-architected`, `azure-observability`).

Pages: [Management](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/management)

### Governance

- Replace change-advisory boards with **automated guardrails** (Azure Policy) and compliance audits.
- Base policies on business controls or regulations, starting from the Azure landing zone
  reference policy set.
- Assign at the highest appropriate level; use exclusions at lower levels only when needed; keep
  root-level assignments few.
- Prefer built-in policies; use remediation tasks for existing (brownfield) resources.
- Control resource provider registration at subscription or management group level.
- Enforce required tags (CAF mentions the append effect) and use a tag structure that supports
  chargeback.
- Use Azure Policy to restrict allowed regions, resource types and SKUs.
- Use Cost Management budgets and alerts; consider reservations, savings plans and Azure Hybrid Benefit.

Page: [Governance](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/governance)

### Platform automation and DevOps

Decide: IaC language, repository layout, pipelines, identities for deployment, and how the
platform team ships changes safely.

- CAF's recommended implementation is the Azure Landing Zones IaC Accelerator (Bicep or Terraform
  on Azure Verified Modules), which runs in four phases: planning, prerequisites, bootstrap, run.
- Our recommendation (not a CAF quote): give pipelines a workload identity with a federated
  credential (OIDC) instead of a stored secret; see `azure-identity-security`.

Pages: [Platform automation and DevOps](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/platform-automation-devops),
[Implementation options](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/implementation-options)
