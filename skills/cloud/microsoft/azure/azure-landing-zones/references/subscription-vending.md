# Subscription vending

Subscription vending is the platform mechanism for issuing governed subscriptions to workload
teams programmatically. It applies the subscription democratization principle: the subscription,
not the resource group, is the unit of workload management and scale.

Source: [Subscription vending](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/subscription-vending).

## Roles

| Team | Responsibility |
|------|----------------|
| Cloud Center of Excellence (CCoE) | Business logic and approval rules |
| Workload team | Submits requests; deploys and operates the workload |
| Platform team | Creates, configures and places the subscription; keeps governance |

## Process

1. **Business logic and approval** — automate intake and approval, integrate with ITSM tooling,
   and trigger a deployment pipeline.
2. **Request** — a standard, easy-to-find request form (see the asset template).
3. **Networking** — allocate a non-overlapping address space (use IPAM); platform creates hub-peered VNets.
4. **Placement** — choose the management group (Corp, Online, Local, Sandbox) and check quotas.
5. **Create and configure** — IaC sets tags, Production or DevTest offer, identity and RBAC.
6. **Budget** — create a budget with alerts from the request; budgets do not stop spending.
7. **Hand over** — the workload team deploys and operates; the platform team can move the
   subscription between management groups later.

## Data to collect at intake

- Expected budget
- Subscription owners (users or service principals in the directory; guests not allowed)
- Networking needs (connectivity to Corp, internet exposure, address space size)
- Business criticality and data confidentiality
- Production or DevTest designation (DevTest pricing has different terms and is not available
  for every agreement type)
- Workload identity needs
- Anything needed to decide management group placement

## Automation building blocks

- Bicep: subscription vending pattern module in the Azure Verified Modules registry
  (`avm/ptn/lz/sub-vending`), also reachable via `aka.ms/lz-vending/bicep`.
- Terraform: `Azure/lz-vending/azurerm` module, also via `aka.ms/lz-vending/tf`.
- Pipelines: Azure Pipelines or GitHub Actions.
- Moving subscriptions between management groups: `Microsoft.Management/managementGroups/subscriptions`
  (Bicep) or `azurerm_management_group_subscription_association` (Terraform).

## Recommendations

- Gather requirements up front; they drive deployment parameters and approvals.
- Design for several subscriptions per workload and for subscription limits.
- Apply tags consistently for Cost Management reporting.
- Limit owners; use Microsoft Entra groups with PIM for groups for elevated access.
- Use managed identities for workloads; service principals cannot use PIM and hold standing access.
- Use cost allocation rules for shared services.
