---
name: azure-iac-bicep
description: >-
  Guides infrastructure as code on Azure with Bicep: language best practices, modules and Azure
  Verified Modules, .bicepparam parameter files, linting, what-if, deployment stacks, Azure
  Developer CLI templates and GitHub Actions pipelines that sign in with OpenID Connect federated
  credentials, plus a neutral comparison with Terraform AzureRM and AzAPI. Use when the user writes
  or reviews Bicep, sets up an infrastructure pipeline for Azure, or chooses between Bicep and
  Terraform.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, bicep, infrastructure-as-code, arm, azure-verified-modules, deployment-stacks, what-if, azd, github-actions, oidc, terraform"
---

# Azure Infrastructure as Code with Bicep

Bicep is Azure's domain-specific language for Azure Resource Manager (ARM) deployments. It compiles
to ARM JSON, needs no state file, and gets new resource types and API versions on the day ARM does.
This skill helps Claude write Bicep that follows Microsoft's best practices, structure it into
modules, preview and govern deployments, ship it through a secretless pipeline, and choose fairly
between Bicep and Terraform.

## When to use

- Writing, refactoring or reviewing `.bicep` and `.bicepparam` files.
- Choosing module sources: local modules, private registries, template specs, Azure Verified Modules (AVM).
- Setting up what-if, deployment stacks or `azd` templates.
- Building a GitHub Actions workflow that deploys Bicep with OpenID Connect (OIDC) federated credentials.
- Deciding between Bicep and Terraform (AzureRM and AzAPI providers) for a team or estate.

## When not to use

- Generic CI/CD design across clouds: use `devops-cicd`.
- Landing zone and management group architecture decisions: use `azure-landing-zones` (this skill covers how to deploy them, not what to build).
- Identity design beyond the deployment identity: use `azure-identity-security`.
- Platform teams building golden paths and self-service: use `platform-engineering` alongside this skill.

## Core principles

1. **Declarative, idempotent, reviewable.** Every change goes through a pull request with lint, build and what-if output attached. Re-running a deployment with the same inputs must be safe.
2. **Safe defaults, few knobs.** Parameters only for values that really vary per environment; secure defaults (TLS 1.2, no public blob access, Entra auth, no shared keys) baked in. Use `@allowed` sparingly.
3. **Symbolic references over strings.** Let Bicep infer dependencies from symbolic names; use `existing` for resources you do not deploy; avoid `resourceId()` and `reference()` where a symbolic reference works; use `parent` instead of constructed child names.
4. **Reuse before you write.** Prefer Azure Verified Modules or your own registry modules for common resources; write local modules for workload-specific composition.
5. **No secrets in templates, parameters or outputs.** Use `@secure()`, Key Vault references (`getSecret` in `.bicepparam`) and managed identities. Deployment outputs are stored in deployment history.
6. **Secretless pipelines.** Sign in from CI with OIDC federated credentials scoped to branch or environment, and least-privilege roles at the narrowest scope.
7. **Control drift and deletion deliberately.** Use deployment stacks when you need lifecycle management (cleanup of removed resources, deny assignments); otherwise use incremental deployments with what-if review.

## Workflow

1. **Clarify scope.** Ask:
   - Target scope: resource group, subscription, management group or tenant?
   - Environments and how they differ (SKU, redundancy, network isolation)?
   - Existing IaC (ARM JSON, Terraform, scripts, portal-built)? Need to import or co-exist?
   - CI/CD platform and branching model; who approves production?
   - Policy constraints (allowed regions, required tags, private endpoints only)?
2. **Choose the tool** if not decided: use the Decision guide and [references/terraform-comparison.md](references/terraform-comparison.md). Do not push Bicep onto a team already productive with Terraform for multicloud estates.
3. **Lay out the repository.** `infra/main.bicep` as entry point, `infra/modules/` for local modules, one `main.<env>.bicepparam` per environment, `bicepconfig.json` next to the templates. For `azd`, follow the template structure (`azure.yaml`, `infra/`, `src/`).
4. **Write the templates.** Apply [references/bicep-practices.md](references/bicep-practices.md): naming with `uniqueString()`, descriptions on every parameter, min and max lengths on names, recent API versions, `existing` references, no secrets in outputs. Prefer AVM for standard resources; pin module versions.
5. **Lint and build locally.** `az bicep lint --file infra/main.bicep` and `az bicep build-params --file infra/main.dev.bicepparam`. Fix every Error-level finding.
6. **Preview.** Run what-if against each environment; read the change types and investigate every unexpected `Delete`, `Modify` or `Create`. See [references/deployment-lifecycle.md](references/deployment-lifecycle.md).
7. **Decide on lifecycle management.** If removed resources must be cleaned up, or resources must be protected from out-of-band changes, deploy as a deployment stack with an explicit `ActionOnUnmanage` and deny setting.
8. **Automate.** Set up OIDC federated credentials and a workflow with lint, what-if on pull requests and deploy on merge with environment protection. Start from the starter in `assets/`. See [references/cicd-github-actions.md](references/cicd-github-actions.md).
9. **Deliver:** the template files, parameter files, `bicepconfig.json`, the workflow, a note of required role assignments for the deployment identity, and the what-if output for review.

## Decision guide

| Situation | Prefer | Instead of | Why |
|---|---|---|---|
| Azure-only estate, new IaC | Bicep | ARM JSON | Concise syntax, same engine, day-zero resource support |
| Multicloud, hybrid or on-premises resources in one workflow | Terraform | Bicep | Bicep targets Azure only |
| Terraform team needs a resource or property not yet in AzureRM | AzAPI provider for that resource | Waiting or scripts | AzAPI calls ARM REST APIs directly with any API version |
| Standard resource (Key Vault, storage, AKS) | Azure Verified Module from `br/public:avm/...` | Hand-written module | Maintained, tested, consistent interface |
| Workload-specific composition | Local module in `infra/modules` | Monolithic `main.bicep` | Readability, reuse across environments |
| Share modules across teams | Private registry (`br:`) or template specs (`ts:`) | Copying files | Versioned and access-controlled |
| Per-environment values | `.bicepparam` files | JSON parameter files | Type-checked against the template; supports expressions and Key Vault references |
| Review before deployment | what-if in the pull request | Deploying to find out | Shows Create, Modify, Delete before they happen |
| Remove resources deleted from code; protect managed resources | Deployment stack | Complete mode | Stacks manage lifecycle and deny settings across scopes |
| App plus infra inner loop for developers | `azd` template | Hand-rolled scripts | `azd up` provisions and deploys consistently |
| CI sign-in to Azure | OIDC federated credential | Client secret in a repository secret | No long-lived secret to leak or rotate |

## Patterns and anti-patterns

### Good module consumption

```bicep
module kv 'br/public:avm/res/key-vault/vault:0.11.0' = {
  params: {
    name: 'kv-${workloadName}-${uniqueString(resourceGroup().id)}'
  }
}
```

Pin the version, review the module's changelog before upgrading, and enable the
`use-recent-module-versions` linter rule to be told when a newer version exists. (Module versions
above are examples; check the AVM index for the current version.)

### Reference existing resources symbolically

```bicep
resource logs 'Microsoft.OperationalInsights/workspaces@2025-02-01' existing = {
  name: logAnalyticsName
  scope: resourceGroup(sharedResourceGroupName)
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${workloadName}'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id   // implicit reference, no resourceId() string building
  }
}
```

### Do and don't

- ✅ `uniqueString(resourceGroup().id)` combined with a meaningful prefix for globally unique names.
- ✅ `@description` on every parameter and output; `@minLength`/`@maxLength` on name parameters.
- ✅ Implicit dependencies through symbolic references.
- ✅ Child resources with `parent:` or nested declarations.
- ✅ `@secure()` for secret parameters; `getSecret()` in `.bicepparam` to read from Key Vault.
- ❌ Outputs that expose `listKeys()` results or secure parameters (the linter flags these).
- ❌ Hard-coded environment URLs such as `management.azure.com` (use `environment()`).
- ❌ `dependsOn` lists that duplicate what symbolic references already imply.
- ❌ Symbolic names that contain "name" (`storageAccountName` as a resource symbol), which reads as a string.
- ❌ One giant parameter object that hides what each environment changes.
- ❌ Deploying to production from a developer workstation.

## Checklist

- [ ] Target scope and environments agreed; repository layout set.
- [ ] `bicepconfig.json` committed with linter rules at agreed levels.
- [ ] Every parameter has a description; names have length limits; defaults are safe.
- [ ] No secrets in parameters files, outputs or source control.
- [ ] API versions recent and pinned; module versions pinned.
- [ ] `az bicep lint` and `az bicep build-params` pass in CI.
- [ ] what-if runs on every pull request and the output is reviewed.
- [ ] Deployment identity uses OIDC federated credentials with subjects bound to branch or environment.
- [ ] Deployment identity has least privilege at the narrowest scope; role-assignment rights only where templates create role assignments.
- [ ] Production deploys gated by a protected GitHub environment.
- [ ] Deployment stacks (if used) have explicit `ActionOnUnmanage` and deny settings, with excluded principals as groups.
- [ ] Drift and out-of-band changes are detected (what-if on a schedule or stacks with deny settings).

## Sharp edges

- **what-if is a preview, not a guarantee.** It cannot evaluate `reference()` results, may report noise for properties the provider normalizes, and has limits on nested templates and resource groups. Read it as a review aid.
- **Complete mode deletes** everything in the resource group not in the template. Prefer deployment stacks for intentional cleanup.
- **Deny settings apply to the control plane only** and only to resources the stack created explicitly. Data plane operations are not blocked.
- **Excluded principals are limited** (up to five per stack); use groups.
- **`BypassStackOutOfSyncError`** exists for recovery; do not set it by default.
- **Federated credential subjects must match exactly.** A job with `environment:` uses the environment subject, not the branch subject. Pattern matching is not supported for branches and tags unless you use a flexible claims expression.
- **New GitHub repositories use immutable subject claims** (owner and repository IDs in the subject) by default for repositories created, renamed or transferred after 15 July 2026. Copy the exact subject the token presents.
- **Contributor cannot create role assignments.** Templates that assign roles need a deployment identity with role-assignment rights, ideally constrained with conditions.
- **Public registry changes.** Non-AVM modules have been retired from the public Bicep registry; existing references to them need a plan.
- **`.bicepparam` needs recent tooling** (Bicep CLI and Azure CLI versions that support it); pin tool versions in CI if you rely on newer features such as `extends` or `using none`.

## Related skills

- `devops-cicd` for pipeline design, environments and release strategies.
- `azure-landing-zones` for what the platform should look like before you deploy it.
- `azure-identity-security` for managed identities, role design and Key Vault.
- `azure-well-architected` for reliability, security and cost trade-offs encoded in templates.
- `platform-engineering` and `architecture-governance` for module catalogs, policy and paved roads.
- `git-workflows` for branching and pull request practices that feed the pipeline.

## Reference files

| File | Contents |
|---|---|
| [references/bicep-practices.md](references/bicep-practices.md) | Language best practices, modules, AVM, `.bicepparam`, linter configuration |
| [references/deployment-lifecycle.md](references/deployment-lifecycle.md) | what-if, deployment stacks, `azd` templates and commands |
| [references/cicd-github-actions.md](references/cicd-github-actions.md) | OIDC federated credentials, subject claims, workflow structure, `azure/bicep-deploy` inputs |
| [references/terraform-comparison.md](references/terraform-comparison.md) | Bicep versus Terraform, AzureRM versus AzAPI, coexistence |
| `assets/main.bicep` | Starter: Log Analytics, Application Insights (Entra-only ingestion), managed identity, hardened storage, role assignment |
| `assets/main.bicepparam` | Starter parameters file |
| `assets/bicepconfig.json` | Linter configuration with security rules at Error level |
| `assets/workflows/deploy-infra.yml` | GitHub Actions: lint, what-if on pull requests, deploy on main with OIDC |

## Sources

- https://learn.microsoft.com/azure/azure-resource-manager/bicep/best-practices
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/modules
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/parameter-files
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/key-vault-parameter
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/linter
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/linter-rule-outputs-should-not-contain-secrets
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/bicep-cli
- https://learn.microsoft.com/cli/azure/bicep
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/deploy-what-if
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/deployment-stacks
- https://learn.microsoft.com/azure/azure-resource-manager/bicep/deploy-github-actions
- https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect
- https://learn.microsoft.com/entra/workload-id/workload-identity-federation-create-trust
- https://learn.microsoft.com/azure/developer/azure-developer-cli/azd-templates
- https://learn.microsoft.com/azure/developer/terraform/comparing-terraform-and-bicep
- https://learn.microsoft.com/azure/developer/terraform/overview-azapi-provider
- https://learn.microsoft.com/azure/templates/microsoft.insights/components
- https://docs.github.com/en/actions/reference/security/oidc
- https://github.com/Azure/bicep-registry-modules (AVM source, used to confirm the Application Insights connection string output)
