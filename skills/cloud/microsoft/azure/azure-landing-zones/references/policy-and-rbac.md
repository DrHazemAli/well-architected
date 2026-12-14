# Azure Policy and RBAC at landing zone scale

## Policy effects

Azure Policy supports these effects (each definition has exactly one):
`addToNetworkGroup`, `append`, `audit`, `auditAction`, `auditIfNotExists`, `deny`, `denyAction`,
`deployIfNotExists`, `disabled`, `manual`, `modify`, `mutate`.

Evaluation order for Resource Manager requests: `disabled` first; then `append` and `modify`
(they can change the request); then `deny`; `audit`; `manual`; `auditIfNotExists`; `denyAction`
last. `auditIfNotExists` and `deployIfNotExists` are evaluated after the resource provider returns
success.

Source: [Azure Policy definitions effect basics](https://learn.microsoft.com/azure/governance/policy/concepts/effects).

| Goal | Typical effect | Notes |
|------|----------------|-------|
| Block non-compliant creation (allowed regions, no public IP) | `deny` | Roll out with `DoNotEnforce` first |
| Block deletion of critical resources | `denyAction` | Use narrowly |
| Report only | `audit` / `auditIfNotExists` | Good first step for new controls |
| Add or fix a property (tags, settings) | `modify` / `append` | `modify` needs a managed identity on the assignment |
| Deploy a companion resource (diagnostic settings, DNS records) | `deployIfNotExists` | Needs a managed identity with the roles in the definition's `roleDefinitionIds` |

Remediation identity: `deployIfNotExists` and `modify` act through a managed identity on the policy
assignment. The portal grants that identity the roles listed in the definition's
`roleDefinitionIds` automatically; with an SDK, CLI or IaC you must grant them yourself, and if
`roleDefinitionIds` changes later you must grant the new roles manually, even in the portal.
Source: [Remediate non-compliant resources](https://learn.microsoft.com/azure/governance/policy/how-to/remediate-resources).

## Assignment practice (CAF governance)

- Start from the Azure landing zone reference policy set (`aka.ms/alz/policies`) and built-in
  definitions.
- Assign at the highest appropriate management group. Keep root-level assignments few so
  inheritance stays easy to debug.
- Use exclusions or exemptions at lower scopes only when needed, and record why.
- Use remediation tasks to bring existing resources into compliance.
- Group policies into initiatives per control objective (security baseline, cost, networking).

## CLI snippets (verified against the Azure CLI reference)

Assign at a management group with parameters:

```bash
az policy assignment create \
  --scope "/providers/Microsoft.Management/managementGroups/<mg-name>" \
  --policy <policy-definition-name-or-id> \
  -p "{ 'allowedLocations': { 'value': [ 'westeurope', 'northeurope' ] } }"
```

Assign in audit-only mode first:

```bash
az policy assignment create --name <assignment-name> \
  --policy <policy-definition-name-or-id> \
  --enforcement-mode DoNotEnforce
```

Assign a `deployIfNotExists`/`modify` policy with a system-assigned identity (location required):

```bash
az policy assignment create --name <assignment-name> \
  --policy <policy-definition-name-or-id> \
  --mi-system-assigned --location westeurope
```

`--enforcement-mode` accepts `Default`, `DoNotEnforce` and `Enroll`. Identity flags include
`--mi-system-assigned`, `--mi-user-assigned`, `--identity-scope` and `--role`.
Source: [az policy assignment](https://learn.microsoft.com/cli/azure/policy/assignment).

## Inspecting the hierarchy with Azure Resource Graph (KQL)

Count subscriptions per management group (from Microsoft's samples):

```kusto
ResourceContainers
| where type =~ 'microsoft.management/managementgroups'
| project mgname = name
| join kind=leftouter (resourcecontainers | where type=~ 'microsoft.resources/subscriptions'
| extend  mgParent = properties.managementGroupAncestorsChain | project id, mgname = tostring(mgParent[0].name)) on mgname
| summarize count() by mgname
```

Show the management group ancestors of each subscription:

```kusto
ResourceContainers
| where type =~ 'microsoft.resources/subscriptions'
| extend  mgParent = properties.managementGroupAncestorsChain
| mv-expand with_itemindex=MGHierarchy mgParent
| project subscriptionId, name, mgParent, MGHierarchy, mgParent.name
```

Source: [Resource Graph samples for management groups](https://learn.microsoft.com/azure/governance/management-groups/resource-graph-samples).

## RBAC at scale

From [Best practices for Azure RBAC](https://learn.microsoft.com/azure/role-based-access-control/best-practices)
and the CAF management group guidance:

- Grant least privilege at the narrowest scope that works.
- Keep subscription owners to a maximum of three.
- Limit privileged administrator role assignments; prefer job-function roles; if you must grant a
  role that can create role assignments, add a condition to constrain it.
- Use Microsoft Entra Privileged Identity Management for just-in-time elevation.
- Assign roles to groups, not individual users (role assignments per subscription are limited).
- Use role definition IDs, not names, in scripts and IaC.
- Avoid `*` wildcards in custom role definitions.
- Workload teams get roles at subscription or resource group scope through vending, never at
  management group scope. Platform team management group roles go through PIM.

### RBAC matrix template

| Group (Entra) | Role | Scope | Assignment type | Approver |
|---------------|------|-------|-----------------|----------|
| platform-network-admins | Network Contributor | Connectivity management group | PIM eligible | Platform lead |
| app-x-prod-operators | Contributor | app-x-prod subscription | PIM eligible | Workload owner |
| app-x-prod-readers | Reader | app-x-prod subscription | Active | Workload owner |
