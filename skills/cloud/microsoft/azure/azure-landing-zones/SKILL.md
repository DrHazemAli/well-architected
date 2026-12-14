---
name: azure-landing-zones
description: >-
  Designs and reviews Azure landing zones following the Cloud Adoption Framework: design areas,
  management group and subscription hierarchy, Azure Policy and RBAC at scale, platform versus
  workload (application) landing zones, subscription vending, hub-and-spoke versus Virtual WAN
  networking, and the Bicep/Terraform accelerators built on Azure Verified Modules. Use when the
  user mentions landing zones, CAF, enterprise-scale, management groups, subscription design,
  policy guardrails or hub-spoke.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, landing-zones, cloud-adoption-framework, caf, management-groups, azure-policy, rbac, hub-spoke, virtual-wan, subscription-vending"
---

# Azure Landing Zones

An Azure landing zone is Microsoft's recommended architecture for governing, securing and scaling
a multi-subscription Azure environment. It has two parts: a **platform landing zone** (the shared
foundation: management group hierarchy plus centralized services such as connectivity, identity,
management and security) and **workload landing zones** (one per workload, where application teams
deploy within the platform's guardrails). Current Cloud Adoption Framework (CAF) pages say
"workload landing zones"; older material and many teams say "application landing zones". A good
landing zone lets teams get a governed subscription quickly, enforces controls through Azure
Policy rather than review boards, and is deployed and changed through infrastructure as code.

## When to use

- Designing a new Azure tenant foundation or reviewing an existing one ("brownfield").
- Deciding the management group hierarchy, subscription model or policy assignment scopes.
- Choosing between traditional hub-and-spoke and Azure Virtual WAN.
- Setting up subscription vending for workload teams.
- Picking an implementation path: IaC accelerator (Bicep or Terraform with Azure Verified
  Modules), Azure Verified Modules directly, or the portal accelerator.

## When not to use

- Reviewing a single workload's architecture: use `azure-well-architected`.
- Detailed workload identity, Key Vault and private endpoint design: use `azure-identity-security`.
- Writing Bicep modules in general: use `azure-iac-bicep`.
- Organization-wide architecture governance processes beyond Azure: use `architecture-governance`.
- Workforce identity, SSO and Conditional Access strategy: use `enterprise-identity-access`.

## Core principles

CAF names five landing zone design principles. Use them to judge every decision:

1. **Subscription democratization** — workload teams get their own subscriptions and manage them
   inside platform guardrails.
2. **Policy-driven governance** — Azure Policy enforces security, governance and regulatory
   controls, independent of the deployment tool.
3. **Single control and management plane** — use Azure Resource Manager directly; avoid custom
   portals or abstraction layers in front of it.
4. **Application-centric service model** — focus on applications, and treat IaaS and PaaS
   workloads alike, rather than lifting and shifting infrastructure.
5. **Alignment with Azure-native design and roadmaps** — prefer Azure-native platform services.

## Workflow

### 1. Gather requirements (ask first)

- Number of Microsoft Entra tenants and why (one platform landing zone per tenant is typical).
- Billing agreement type (EA, MCA, CSP) — programmatic subscription creation needs one; see
  [references/subscription-vending.md](references/subscription-vending.md).
- Compliance frameworks and data residency or sovereignty requirements.
- Hybrid connectivity: ExpressRoute, VPN, SD-WAN, number of branch sites, regions in use.
- Existing on-premises identity (AD DS) and DNS.
- Team model: is there a platform team? Who owns networking, security and identity?
- IaC preference (Bicep or Terraform) and pipeline platform (Azure DevOps or GitHub).
- Greenfield or brownfield (existing subscriptions, policies, VNets).

### 2. Walk the design areas in order

CAF says to evaluate the design areas sequentially and move on once each is addressed:

| Group | Design area | Decide |
|-------|-------------|--------|
| Environment | Azure billing and Microsoft Entra tenant | Tenant count, enrollment, billing scopes |
| Environment | Identity and access management | RBAC model, PIM, hybrid identity, emergency access |
| Environment | Resource organization | Management groups, subscriptions, naming, tagging |
| Environment | Network topology and connectivity | Hub-and-spoke or Virtual WAN, IP plan, DNS, hybrid |
| Compliance | Security | Defender for Cloud, SIEM, key management, baseline |
| Compliance | Management | Inventory and visibility, operational compliance, protect and recover |
| Compliance | Governance | Policy initiatives, cost management, tagging enforcement |
| Compliance | Platform automation and DevOps | IaC, pipelines, platform team operating model |

Details per area: [references/design-areas.md](references/design-areas.md).

### 3. Design the management group hierarchy

Start from the CAF reference hierarchy and change it only for a real requirement:

```text
Tenant root group
└── <intermediate root, for example "contoso">
    ├── Platform
    │   ├── Security        (SIEM, for example Microsoft Sentinel)
    │   ├── Management      (Log Analytics workspace, monitoring)
    │   ├── Connectivity    (hub VNets or Virtual WAN, Azure Firewall, private DNS zones)
    │   └── Identity        (AD DS VMs or Microsoft Entra Domain Services)
    ├── Landing zones
    │   ├── Corp            (connected to the corporate network through the hub)
    │   ├── Online          (internet-facing, or no VNet needed)
    │   └── Local           (Azure Local hybrid workloads)
    ├── Sandbox             (less restrictive, isolated from Corp/Online)
    └── Decommissioned      (cancelled subscriptions awaiting deletion)
```

Rules from CAF:
- Keep it flat: three to four levels is ideal (the platform supports six below the root).
- Do **not** create management groups for prod/dev/test; use separate subscriptions instead.
- Do **not** model regions unless regulation requires it.
- Set a **default management group** for new subscriptions (for example Sandbox) so nothing lands
  under the tenant root.
- Turn on RBAC authorization for management group creation (hierarchy settings).
- Do not grant workload teams roles at management group scope; grant at subscription or
  resource group scope, typically through subscription vending.

### 4. Define policy and RBAC at scale

- Start from the Azure landing zone reference policy set (`aka.ms/alz/policies`), not a blank
  sheet. Prefer built-in definitions.
- Assign at the highest appropriate management group; keep root-level assignments few.
- Roll out new deny policies with `enforcementMode: DoNotEnforce` first, review compliance, then
  enforce. Use remediation tasks for existing resources.
- Platform roles at management group scope go through Privileged Identity Management (PIM).
- Details and snippets: [references/policy-and-rbac.md](references/policy-and-rbac.md).

### 5. Choose the network topology

Use the CAF criteria (details in [references/network-topology.md](references/network-topology.md)):

- **Virtual WAN** if you need global connectivity across several regions and many on-premises
  sites, SD-WAN integration or more than 30 branch sites with native IPsec, or transitive routing
  between VPN and ExpressRoute.
- **Traditional hub-and-spoke** if you have one or a few regions without a full-mesh need, fewer
  than 30 IPsec site-to-site tunnels, or need full manual control of routing.

### 6. Pick the implementation path

| If… | Prefer… | Because… |
|-----|---------|----------|
| You have IaC skills and want lifecycle management | **Azure Landing Zones IaC Accelerator** (Bicep or Terraform, built on Azure Verified Modules, with Azure DevOps or GitHub) | CAF marks it as the recommended option; it bootstraps repos, pipelines and identities |
| You need to compose your own platform from building blocks | **Azure Verified Modules** for platform landing zone, directly | Reusable modules usable with or without the accelerator |
| You lack IaC skills and need a quick start | **Portal accelerator** | Fast, but less flexible and harder to update; CAF recommends moving to IaC later |
| You must enforce policy as code across many tenants or environments | Add **Enterprise Policy as Code (EPAC)** | Listed by the Architecture Center as a platform deployment option |
| You need workload landing zones at scale | **Subscription vending** modules (Bicep AVM pattern or Terraform `lz-vending`) | Standardized, automated subscription creation and configuration |

### 7. Produce the deliverables

1. Design decision record per design area (decision, options, rationale, owner).
2. Management group diagram and subscription inventory.
3. Policy assignment matrix: initiative, scope, effect, enforcement mode, exemptions.
4. RBAC matrix: group, role, scope, PIM eligible or active.
5. IP address plan and DNS design.
6. Subscription vending request form (template in
   [assets/subscription-request-template.md](assets/subscription-request-template.md)).

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| A workload needs corporate network access | Subscription under **Corp** | Gets hub connectivity and Corp policies |
| A workload is public-facing and needs no private connectivity | Subscription under **Online** | Smaller attack surface, separate policies |
| You need prod and nonprod for one workload | Separate subscriptions in the same management group | CAF advises against environment management groups |
| A team asks for Owner on a management group | Subscription-scope roles via vending, PIM for platform team | Avoids over-permissioning through inheritance |
| You need to group resources for cost or search | Tags enforced by Azure Policy | Cheaper than deepening the hierarchy |
| You need a new policy that may break workloads | Assign with `DoNotEnforce`, review, then `Default` | Measures impact before blocking deployments |
| Many branches or multi-region transit | Virtual WAN | Managed transitive routing |
| Few regions, custom NVAs, granular routing | Hub-and-spoke (with Azure Virtual Network Manager to manage it) | Full routing control |

## Patterns and anti-patterns

```text
✅ One subscription per workload per environment, placed by vending into Corp or Online.
❌ One giant "Production" subscription shared by all teams, separated by resource groups.
```

```text
✅ Policy assigned at the Landing zones management group: deny public IPs on NICs in Corp.
❌ The same policy copied into every subscription by hand, with drift between them.
```

```text
✅ Application Gateway / WAF deployed in the workload landing zone next to the app.
❌ Layer 7 inbound appliances placed in the shared connectivity hub (CAF advises against it).
```

```text
✅ Private DNS zones (privatelink.*) created once in the connectivity subscription and linked to spokes.
❌ Each team creates its own privatelink zone in its spoke, breaking resolution elsewhere.
```

## Checklist

- [ ] Tenant and billing decisions documented
- [ ] Intermediate root management group exists; nothing deployed at tenant root
- [ ] Default management group for new subscriptions is not the tenant root
- [ ] Management group creation requires RBAC authorization
- [ ] Hierarchy is three to four levels; no environment or region management groups without a regulatory reason
- [ ] Policy assignments documented with scope, effect and enforcement mode
- [ ] Workload teams have no standing roles at management group scope
- [ ] Platform privileged roles are PIM-eligible, not permanent
- [ ] Network topology chosen with CAF criteria; IP plan has no overlaps within a routing domain
- [ ] Private DNS zones centralized and linked to all VNets that need them
- [ ] Subscription vending defined (intake data, approval, automation, budget alerts)
- [ ] Platform deployed from IaC in source control with pipelines

## Sharp edges

- **Subscriptions landing in the tenant root** — cause: default management group never set.
  Fix: set a default management group (for example Sandbox) in hierarchy settings.
- **Deny policies breaking deployments on day one** — cause: enforced immediately at a high scope.
  Fix: start with `DoNotEnforce`, check compliance, then enforce; use exemptions sparingly.
- **`deployIfNotExists`/`modify` policies that never remediate** — cause: the assignment's managed
  identity lacks the roles the definition needs. Fix: give the assignment identity the required
  roles at the assignment scope and run remediation tasks for existing resources.
- **Overlapping IP ranges** — blocks peering and hybrid routing later. Fix: central IP address
  management (IPAM) and allocation through vending.
- **Spoke-to-spoke traffic skipping the firewall** — direct spoke peering bypasses hub NVAs. Fix:
  peer spokes only to their regional hub and route spoke-to-spoke traffic through the hub
  firewall or NVA with user-defined routes (UDRs).
- **Orphaned role assignments** — deleting an identity does not delete its role assignments; they
  count toward subscription limits. Fix: clean them up as part of decommissioning.
- **Confusing old and new accelerators** — older docs reference ALZ-Bicep and other repos; current
  CAF implementation options point to the IaC Accelerator and Azure Verified Modules. Check the
  live implementation options page before starting.

## Related skills

- `azure-well-architected` — reviewing workloads that land in the zones.
- `azure-identity-security` — managed identities, Key Vault, private endpoints, Defender for Cloud.
- `azure-iac-bicep` — authoring and testing the Bicep behind the platform.
- `azure-observability` — the management subscription's monitoring design.
- `architecture-governance`, `platform-engineering` — operating model for the platform team.
- `enterprise-identity-access` — workforce identity and Conditional Access.

## Reference files

| File | Read it when |
|------|--------------|
| [references/design-areas.md](references/design-areas.md) | Working through each CAF design area |
| [references/network-topology.md](references/network-topology.md) | Choosing hub-and-spoke or Virtual WAN, DNS and private endpoints |
| [references/policy-and-rbac.md](references/policy-and-rbac.md) | Writing policy assignments and RBAC at scale, with CLI and KQL |
| [references/subscription-vending.md](references/subscription-vending.md) | Designing the subscription request and creation process |
| [assets/subscription-request-template.md](assets/subscription-request-template.md) | Giving workload teams an intake form |

## Sources

- [What is an Azure landing zone?](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/) — platform vs workload landing zones, Corp/Online/Local placement.
- [Azure landing zone design principles](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-principles) — the five principles.
- [Azure landing zone design areas](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-areas) — design area list and order.
- [Management groups (resource organization)](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/resource-org-management-groups) — hierarchy recommendations.
- [Platform landing zone implementation options](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/implementation-options) — IaC accelerator, AVM, portal.
- [Deploy Azure landing zones](https://learn.microsoft.com/azure/architecture/landing-zones/landing-zone-deploy) — accelerators, EPAC, subscription vending modules, workload architectures.
- [Define an Azure network topology](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/define-an-azure-network-topology) — Virtual WAN vs hub-and-spoke criteria.
- [Subscription vending](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/subscription-vending) — vending process.
