# Bicep and Terraform on Azure

Both are first-class ways to deploy Azure. Microsoft documents and supports both, and Azure
Verified Modules are published for both. Choose by estate, team skills and operating model, not by
preference for one syntax.

## Comparison

| Aspect | Bicep | Terraform |
|---|---|---|
| Scope of targets | Azure | Multicloud, SaaS, on-premises via providers |
| State | None; Azure is the source of truth | State file that must be stored, locked and secured |
| New Azure features | Available as soon as the ARM API exists | AzureRM provider support may lag; AzAPI covers the gap |
| Validation | Server-side preflight validation by ARM | `terraform plan` against state and provider |
| Preview | what-if | `terraform plan` |
| Out-of-band changes | Next deployment reconciles declared properties; undeclared resources are left alone in incremental mode | Detected as drift against state; plan proposes to revert |
| Lifecycle and cleanup | Deployment stacks (`ActionOnUnmanage`, deny settings) | Resources removed from configuration are destroyed |
| Language | Bicep DSL | HCL |
| Modules | Local, private registry, template specs, AVM | Local, registries, AVM for Terraform |
| Ecosystem | Azure-focused tooling, VS Code extension | Large provider and tooling ecosystem |

## AzureRM and AzAPI

- **AzureRM** is the default provider: curated resources with friendly schemas.
- **AzAPI** is a thin layer over the ARM REST API. It can manage any resource type with any API version, including preview features and properties that AzureRM does not yet expose.
- Useful AzAPI resources: `azapi_resource` (full resource), `azapi_update_resource` (set properties on a resource managed elsewhere, such as an AzureRM resource missing one property), and `azapi_resource_action` (invoke resource actions).
- Microsoft's recommendation is to start with an AzureRM-primary strategy and adopt AzAPI where needed; `aztfmigrate` helps move resources from AzAPI to AzureRM once support lands.

## How to decide

Choose Bicep when:

- The estate is Azure-only, or Azure-only for the infrastructure in question.
- The team wants no state management and day-zero access to new Azure features.
- You want deployment stacks and deny settings for lifecycle and protection.

Choose Terraform when:

- One workflow must manage several clouds, SaaS (DNS, CDN, identity providers) or on-premises resources.
- The organization already runs Terraform at scale with state, policy and module tooling in place.
- Teams depend on Terraform-specific ecosystem tools.

Either is fine when the team is skilled in it and the estate is Azure-only. Avoid running both on
the same resources; split by layer (for example, Terraform for the platform, Bicep for workload
teams) with clear ownership if you must mix.

## Coexistence and migration notes

- Never let two tools manage the same resource; the second will fight the first.
- Pass identifiers between layers through outputs, Key Vault or App Configuration, not by duplicating names.
- Moving from ARM JSON to Bicep: `bicep decompile` gives a starting point; clean up the result before adopting it.
- Moving between Bicep and Terraform: import existing resources rather than recreating them, and run what-if or plan until it shows no changes before switching ownership.
- Keep policy enforcement (Azure Policy) independent of the IaC tool so guardrails hold whichever tool deploys.
