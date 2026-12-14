# Microsoft Foundry resources, models, deployment types and quota

## Resource model

| Concept | What it is | Notes |
|---|---|---|
| Foundry resource | `Microsoft.CognitiveServices/accounts` with `kind: 'AIServices'` and `allowProjectManagement: true` | Hosts model deployments, connections, networking, keys and policies |
| Project | `Microsoft.CognitiveServices/accounts/projects` | Unit of work for a team or app: agents, evaluations, files, project-level connections |
| Deployment | `Microsoft.CognitiveServices/accounts/deployments` | A model version with a deployment type (SKU) and capacity |
| Hub-based project | Older model built on Azure Machine Learning hubs | Shown in the Foundry (classic) portal; avoid for new work unless a feature requires it |
| Azure OpenAI resource | Older resource kind for OpenAI models | Can be upgraded to a Foundry resource while keeping endpoint and keys |

Portal: `https://ai.azure.com`. Foundry Agent Service runs agents inside projects, with a basic
setup (Microsoft-managed storage) or a standard setup (your own Cosmos DB, Storage and AI Search,
which the baseline architecture uses).

## Roles

Use the Foundry built-in roles. Microsoft's guidance is not to assign roles that start with
"Cognitive Services" in Foundry scenarios (Cognitive Services Usages Reader is the exception for
quota visibility), and not to use Azure AI Developer for Foundry projects (it targets Azure Machine
Learning workspaces and hubs).

| Role | Typical holder |
|---|---|
| Foundry Agent Consumer | Principals that only interact with agent endpoints in a project (least privilege for agent callers) |
| Foundry User (formerly Azure AI User) | Developers building and testing, and app identities calling models; reader access plus project data actions. For keyless inference, assign at the Foundry resource scope |
| Foundry Project Manager | Leads who manage projects and may assign the Foundry User role to others |
| Foundry Account Owner | Platform team: full management of projects and the resource (including models); may assign Foundry User, ACR and monitoring roles |
| Foundry Owner | Highly privileged self-service role combining management and building; may assign Foundry User, ACR and monitoring roles |

Automation that creates model deployments needs a role that can manage models on the account
(for example Foundry Account Owner). Check the current role tables before granting; some
managed-compute scenarios in the docs still reference Cognitive Services Contributor.

## Deployment types

| Deployment type (SKU name) | Data processing location | Billing | Use for |
|---|---|---|---|
| Global Standard (`GlobalStandard`) | Any Azure region | Pay per token | Default for most workloads |
| Global Provisioned (`GlobalProvisionedManaged`) | Any Azure region | Reserved throughput units | Predictable high volume |
| Global Batch (`GlobalBatch`) | Any Azure region | Discounted per token; 24-hour target | Large asynchronous jobs |
| Data Zone Standard (`DataZoneStandard`) | Within the data zone (for example US or EU) | Pay per token | Residency within a geography |
| Data Zone Provisioned (`DataZoneProvisionedManaged`) | Within the data zone | Reserved throughput units | Residency plus predictable throughput |
| Data Zone Batch (`DataZoneBatch`) | Within the data zone | Discounted per token | Batch with residency |
| Standard (`Standard`) | Within the resource's geography | Pay per token | Single-region deployment; no availability zone redundancy |
| Regional Provisioned (`ProvisionedManaged`) | Within the resource's geography | Reserved throughput units | Geography-bound processing with reserved throughput |
| Developer (`DeveloperTier`) | Any Azure region, no residency guarantee | Pay per token | Evaluating fine-tuned models only; no SLA; deleted after 24 hours |

Data stored at rest remains in the designated Azure geography for every type; the deployment type
controls where prompts and responses are processed (data zones are US, EU and Asia Pacific). Model and region availability differ by type; check the model
availability tables before committing.

## Quota and rate limits

- Quota is assigned in tokens per minute (TPM) **per subscription, per region, per model, per deployment type**. A deployment takes a slice of that quota as its capacity.
- For quota-based deployments, one capacity unit equals 1,000 TPM.
- Requests per minute (RPM) are derived from TPM for many models (for example, a fixed ratio for older chat models); reasoning models use different ratios. Check the quota page for each model.
- Changes to deployment capacity can take up to about 15 minutes to take effect.
- Requests that fail still count toward rate limits.

Handle 429 responses:

- Honor `retry-after-ms` (or `retry-after`) when present; otherwise use exponential backoff with jitter.
- Keep `max_tokens` or `max_output_tokens` realistic; rate limiting estimates tokens per request up front.
- Spread load across deployments or regions with an AI gateway when one deployment's quota is not enough.
- Monitor 429 rate as a capacity signal, not just an error.

Check usage and quota from the CLI:

```bash
az cognitiveservices usage list --location eastus --output table
```

## Deploying models

Azure CLI:

```bash
az cognitiveservices account deployment create \
  --resource-group rg-ai-dev \
  --name <foundry-resource-name> \
  --deployment-name chat \
  --model-name <model-name> \
  --model-version "<model-version>" \
  --model-format OpenAI \
  --sku-name GlobalStandard \
  --sku-capacity 50
```

Bicep (Foundry resource, project and one deployment):

```bicep
@description('Globally unique custom subdomain for the Foundry resource.')
param foundryName string
param location string = resourceGroup().location

@description('Model name, for example a chat model available in the region.')
param modelName string

@description('Model version to pin.')
param modelVersion string

@description('Capacity in units of 1,000 TPM.')
param capacity int = 50

resource foundry 'Microsoft.CognitiveServices/accounts@2026-09-01' = {
  name: foundryName
  location: location
  kind: 'AIServices'
  sku: {
    name: 'S0'
  }
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    customSubDomainName: foundryName
    allowProjectManagement: true
    disableLocalAuth: true          // Microsoft Entra ID only
    publicNetworkAccess: 'Disabled' // reach it through a private endpoint
    networkAcls: {
      defaultAction: 'Deny'
    }
  }
}

resource project 'Microsoft.CognitiveServices/accounts/projects@2026-09-01' = {
  parent: foundry
  name: 'chat-app'
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    displayName: 'Chat app'
    description: 'Project for the customer support chat application'
  }
}

resource chatDeployment 'Microsoft.CognitiveServices/accounts/deployments@2026-09-01' = {
  parent: foundry
  name: 'chat'
  sku: {
    name: 'GlobalStandard'
    capacity: capacity
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: modelName
      version: modelVersion
    }
    versionUpgradeOption: 'NoAutoUpgrade'
    // raiPolicyName: '<custom-guardrail-name>'  // assign a custom guardrail
  }
}
```

Notes:

- `versionUpgradeOption` accepts `NoAutoUpgrade`, `OnceCurrentVersionExpired` and `OnceNewDefaultVersionAvailable`. Use `NoAutoUpgrade` in production and upgrade through evaluation.
- Check which models support Foundry Agent Service in a region before choosing one for agents:

  ```bash
  az cognitiveservices model list --location <location> --query "[?model.capabilities.agentsV2=='true']"
  ```

## Calling models

- Use the **v1 API** with the standard `OpenAI()` client and a token provider for Microsoft Entra ID; no `api-version` parameter is needed. Base URL: `https://<resource>.openai.azure.com/openai/v1/`. Token scope: `https://ai.azure.com/.default`.
- `model` in requests is the deployment name.
- Prefer streaming for chat UX; set output token limits; log token usage per request for cost attribution.
