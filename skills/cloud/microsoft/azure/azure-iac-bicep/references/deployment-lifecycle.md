# Deployment lifecycle: what-if, deployment stacks and azd

## what-if

Preview a deployment before it runs:

```bash
az deployment group what-if \
  --resource-group rg-contoso-dev \
  --parameters infra/main.dev.bicepparam

# Preview and confirm in one step (interactive)
az deployment group create \
  --resource-group rg-contoso-dev \
  --parameters infra/main.dev.bicepparam \
  --confirm-with-what-if
```

Subscription, management group and tenant scopes use `az deployment sub what-if`,
`az deployment mg what-if` and `az deployment tenant what-if`.

Change types:

| Change type | Meaning | What to do |
|---|---|---|
| Create | Resource does not exist and will be created | Expected for new resources |
| Delete | Resource exists but is not in the template | Only reported in complete mode; investigate every one |
| Ignore | Resource exists, not in the template, and will be left alone (incremental mode) | Usually fine; may indicate drift |
| NoChange | Resource exists and matches | Fine |
| NoEffect | Property is read-only and the change will be ignored | Fine |
| Modify | Resource exists and properties will change | Read each property change |
| Deploy | Resource exists and will be redeployed, but changes could not be predicted | Investigate; often caused by `reference()` or runtime values |

Practical notes:

- what-if cannot resolve `reference()` and some runtime values, which shows up as `Deploy` or noisy `Modify` entries.
- Use `--result-format ResourceIdOnly` for a compact list and `--no-pretty-print` for JSON output that a pipeline can parse.
- Validation level can be tuned with `--validation-level` (`Provider`, `ProviderNoRbac`, `Template`) in recent Azure CLI versions. Lighter levels validate less, so prefer full provider validation unless you have a reason.
- There are limits on nested templates, resource groups per deployment and run time; very large deployments may need splitting.
- Run what-if on a schedule against production to detect drift from out-of-band changes.

## Deployment stacks

A deployment stack (`Microsoft.Resources/deploymentStacks`) is an Azure resource that manages a
group of resources as a unit, at resource group, subscription or management group scope.

What stacks add:

- **ActionOnUnmanage**: what happens to resources that are no longer in the template: `detachAll` (keep them, stop managing), `deleteResources` (delete resources, keep resource groups) or `deleteAll` (delete resources and resource groups).
- **Deny settings**: `none`, `denyDelete` or `denyWriteAndDelete`, applied as deny assignments to managed resources. They cover control plane operations on resources the stack created explicitly. Data plane operations are not blocked.
- **Exclusions**: up to five excluded principals (use groups) and up to 200 excluded actions. `DenySettingsApplyToChildScopes` extends deny settings to child resources.

Commands (Azure CLI 2.61.0 or later; Azure PowerShell 12.0.0 or later):

```bash
az stack group create \
  --name stack-contoso-dev \
  --resource-group rg-contoso-dev \
  --template-file infra/main.bicep \
  --parameters workloadName=contoso environmentName=dev \
  --action-on-unmanage detachAll \
  --deny-settings-mode denyDelete

az stack group show --name stack-contoso-dev --resource-group rg-contoso-dev
az stack group delete --name stack-contoso-dev --resource-group rg-contoso-dev --action-on-unmanage detachAll
```

Guidance:

- Start with `detachAll` until the team trusts the template, then move to `deleteResources` for environments where cleanup matters.
- Built-in roles: **Azure Deployment Stack Contributor** can manage stacks but cannot create or delete their deny assignments; **Azure Deployment Stack Owner** can also manage stacks with deny settings. Creating or changing a stack whose deny setting is not `none` needs that extra permission at the stack scope.
- `BypassStackOutOfSyncError` exists to recover from out-of-sync stacks. Do not set it by default; it can overwrite changes made by another deployment.
- Portal support is limited (at the time of writing the docs say there is no portal GUI for viewing a stack's managed resources); automate stacks with CLI, PowerShell or the `azure/bicep-deploy` action with `type: deploymentStack`.
- Stacks replace most reasons to use complete mode.

## Azure Developer CLI (azd)

`azd` packages application code and infrastructure into a template that a developer can provision
and deploy with one command.

Template layout:

```text
project/
├── azure.yaml                # project and service configuration
├── infra/
│   ├── main.bicep            # infrastructure entry point
│   └── main.parameters.json  # maps azd environment values to Bicep parameters
├── src/                      # application code (optional)
├── .github/workflows/        # pipelines (optional)
└── .azure/                   # local environment state; do not commit
```

Typical `main.parameters.json` for azd, which substitutes values from the azd environment:

```json
{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  "contentVersion": "1.0.0.0",
  "parameters": {
    "environmentName": { "value": "${AZURE_ENV_NAME}" },
    "location": { "value": "${AZURE_LOCATION}" }
  }
}
```

Commands:

| Command | Purpose |
|---|---|
| `azd init` | Start from a template or initialize an existing project |
| `azd provision` | Deploy the infrastructure in `infra/` |
| `azd package` | Build deployable artifacts |
| `azd deploy` | Deploy application code to provisioned resources |
| `azd up` | Package, provision and deploy in one step |
| `azd down` | Delete the environment's resources |
| `azd env new` / `azd env list` | Manage environments |
| `azd pipeline config` | Configure a CI/CD pipeline with federated credentials |

Use `azd` for developer inner loop and sample-to-production starters. For platform-owned
infrastructure with strict governance, keep a dedicated Bicep pipeline and let `azd` deploy only
application code, or use azd templates that follow your platform's modules.
