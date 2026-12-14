---
name: foundry-models
description: >-
  Chooses, deploys and operates models in Microsoft Foundry Models: catalog (sold by Azure vs partners
  and community), deployment types (Global, Data Zone, Standard, Provisioned, Batch, Developer), TPM
  and RPM quota, 429 handling, model router, fine-tuning at a practical level, model versions,
  auto-upgrade and retirement. Use when the user picks a model or deployment type, hits 429 or quota
  limits, plans PTU, uses model router, fine-tunes, or gets a model retirement notice.
license: MIT
metadata:
  category: microsoft-foundry
  version: "1.0.0"
  tags: "microsoft-foundry, azure, foundry-models, azure-openai, deployment-types, quota, provisioned-throughput, model-router, fine-tuning, model-retirement"
---

# Foundry Models

Microsoft Foundry Models is the catalog and serving layer behind every Foundry app and agent. A model
is useful only through a **deployment**: a named endpoint with a deployment type (where data is
processed and how you pay), a model version, an upgrade policy, quota (TPM/RPM) and a guardrail.
Good work here picks the smallest model and the cheapest deployment type that meet quality, residency
and latency needs, sizes quota from measured traffic, handles 429s properly, and treats model
versions as dependencies with an expiry date.

## When to use

- Choosing a model from the catalog, or between models sold by Azure and partner/community models.
- Choosing a deployment type: Global Standard, Data Zone, Standard, provisioned (PTU), Batch, Developer.
- Sizing TPM quota, handling HTTP 429, requesting quota increases, planning PTU.
- Using model router instead of a single fixed model.
- Deciding whether to fine-tune, and how to deploy and pay for a fine-tuned model.
- Pinning versions, setting the version upgrade option, reacting to deprecation or retirement notices.

## When not to use

- Overall generative AI architecture (RAG, gateway, baseline chat): use `azure-ai-apps`.
- Building agents on top of a deployment: use `foundry-agents`.
- Measuring whether a new model or version is better: use `foundry-evaluation`.
- Content filters and guardrails on a deployment: use `foundry-safety-guardrails`.
- Token, latency and cost dashboards: use `foundry-observability`.

## Core principles

1. **Start with Global Standard** unless residency or latency rules say otherwise. Microsoft's guidance: it launches new models first, has the lowest price and the broadest region coverage.
2. **Residency is chosen by deployment type, not by region alone.** Global types may process data in any Azure region; Data Zone types stay in the US, EU or APAC data zone; Standard and Regional Provisioned stay in the resource's Azure geography.
3. **Quota is per subscription, region, model and deployment type**, measured in TPM, and you assign it to deployments. RPM comes with it at a fixed ratio per model.
4. **Every model version expires.** GA models have an 18-month lifecycle by default (12 months for several partner families); plan upgrades as routine work, not incidents.
5. **Fine-tuning is the last resort, not the first.** Try prompt design, retrieval and a better base model first; fine-tune only with good task data and a held-out evaluation.
6. **Identity, not keys.** Call deployments with Microsoft Entra ID (`DefaultAzureCredential`, scope `https://ai.azure.com/.default`); callers need **Foundry User** (or narrower roles for agents).

## Workflow

1. **Capture requirements.** Task type and modalities, quality bar (with an evaluation set), data residency (none, data zone, geography), latency and latency variance, traffic shape (bursty or steady, requests per minute, tokens per request), budget, and whether you need Microsoft support and SLA (models sold by Azure) or a partner/community model.
2. **Shortlist models.** Use the catalog, model cards, leaderboards and **Compare models** for a first cut. Check that each candidate supports the deployment type and region you need (the "Foundry Models sold by Azure" region availability page). Prototype with instant access (preview) or a Global Standard deployment.
3. **Evaluate candidates** on your own data with `foundry-evaluation` before choosing. Benchmarks do not replace your task.
4. **Choose the deployment type** with the decision guide. Record the reason (residency, latency, cost).
5. **Size quota.** Estimate peak tokens per minute (input + output) and peak requests per second; allocate TPM per deployment, leave headroom, and spread requests evenly within each minute. For steady high volume or strict latency, evaluate provisioned throughput (PTU).
6. **Deploy as code** (Bicep/ARM or REST, see `azure-iac-bicep`): deployment name, SKU (deployment type), capacity, model name and version, `versionUpgradeOption`, and guardrail (`raiPolicyName`).
7. **Handle throttling in the client.** Honour `retry-after-ms`, otherwise exponential backoff with jitter, capped at about 5–10 retries; never stack SDK retries with your own retry library.
8. **Plan the lifecycle.** Set the upgrade option deliberately, subscribe to Azure Service Health (filter `Azure OpenAI Service`), and schedule an evaluation of the replacement model as soon as it is announced.
9. **Revisit cost and capacity monthly** using deployment metrics (`InputTokens`, `OutputTokens`, `ProvisionedUtilization`) and Cost Management; delete idle deployments, especially those with hourly, PTU or GPU charges.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| No residency constraint, variable traffic | Global Standard (`GlobalStandard`) | Highest default quota, new models first, lowest price |
| Data must stay in the US, EU or APAC data zone | Data Zone Standard / Data Zone Provisioned | Processing stays in the Microsoft-defined data zone |
| Data must stay in one Azure geography | Standard or Regional Provisioned (`ProvisionedManaged`) | Geography-bound processing; Standard is best effort with limited model and throughput availability |
| Steady high volume or low latency variance | Provisioned (Global, Data Zone or Regional) | Reserved PTUs give consistent latency; pay for capacity, not tokens |
| Large, non-urgent jobs (classification, backfills) | Global Batch or Data Zone Batch | 50% less than Global Standard; 24-hour target, no real-time SLA |
| Testing a fine-tuned model | Developer (`DeveloperTier`) | Cheap, but no SLA, no residency guarantee, deleted after 24 hours |
| Mixed easy and hard prompts, cost matters | Model router (Balanced mode) | Routes each request to a suitable model in an approved subset |
| You need a guaranteed model behaviour for compliance tests | Single pinned deployment, not model router | Router may pick different models per request |
| Microsoft support and enterprise SLA required | Models sold by Azure | Partner/community models have provider-defined support and SLA |
| Domain style, format or tool use still wrong after prompting and RAG | Fine-tuning (SFT first; DPO or RFT when you have the signal) | Changes weights; does not replace retrieval for current facts |

## Patterns and anti-patterns

### Call a deployment with Entra ID and sane retries (Python)

```python
# pip install openai azure-identity
from azure.identity import DefaultAzureCredential, get_bearer_token_provider
from openai import OpenAI

token_provider = get_bearer_token_provider(
    DefaultAzureCredential(), "https://ai.azure.com/.default"
)
client = OpenAI(
    base_url="https://<resource-name>.openai.azure.com/openai/v1/",
    api_key=token_provider,   # Entra ID token provider, not a key
    max_retries=5,            # SDK honours retry-after; default is 2
)
response = client.responses.create(
    model="<deployment-name>",  # deployment name, e.g. a model-router deployment
    input="Summarize our refund policy in two sentences.",
)
print(response.output_text)
```

### Same call through the Foundry project (C#)

```csharp
// dotnet add package Azure.AI.Projects
// dotnet add package Azure.AI.Extensions.OpenAI
// dotnet add package Azure.Identity
using Azure.AI.Extensions.OpenAI;
using Azure.AI.Projects;
using Azure.Identity;
using OpenAI.Responses;

#pragma warning disable OPENAI001
AIProjectClient project = new(
    endpoint: new Uri("https://<resource-name>.services.ai.azure.com/api/projects/<project-name>"),
    tokenProvider: new DefaultAzureCredential());

ProjectResponsesClient responses = project.ProjectOpenAIClient
    .GetProjectResponsesClientForModel("<deployment-name>");
ResponseResult result = await responses.CreateResponseAsync(
    "Summarize our refund policy in two sentences.");
Console.WriteLine(result.GetOutputText());

// Inventory deployments (for drift checks against your IaC)
foreach (AIProjectDeployment deployment in project.Deployments.GetDeployments())
{
    Console.WriteLine(deployment);
}
#pragma warning restore OPENAI001
```

### Pin a version and choose the upgrade behaviour (ARM REST body)

```json
{
  "sku": { "name": "GlobalStandard", "capacity": 100 },
  "properties": {
    "model": { "format": "OpenAI", "name": "<model-name>", "version": "<model-version>" },
    "versionUpgradeOption": "OnceCurrentVersionExpired",
    "raiPolicyName": "<guardrail-name>"
  }
}
```

`versionUpgradeOption` values: `OnceNewDefaultVersionAvailable`, `OnceCurrentVersionExpired`,
`NoAutoUpgrade`. The Azure CLI can read but not set it; use REST, PowerShell, Bicep or the portal.
`capacity` is in capacity units for pay-per-token SKUs (one unit is 1,000 TPM and 6 RPM for older chat
models; reasoning models use other ratios, see the reference) and in PTUs for provisioned SKUs.

### Do and don't

- ✅ Keep one deployment per workload or tenant tier so a noisy caller cannot exhaust another's TPM.
- ✅ Read `x-ratelimit-remaining-tokens` and slow down before you hit 429.
- ✅ Limit output length to what the scenario needs; only actual tokens count against TPM.
- ✅ Evaluate the replacement model in a parallel deployment before the upgrade date.
- ❌ Requesting more quota for transient 429s on Standard deployments: shared capacity can temporarily lower your effective limit; back off and retry.
- ❌ Bursting a minute's worth of requests in one second: RPM is enforced over 1- or 10-second windows.
- ❌ `NoAutoUpgrade` without an owner and a calendar entry: the deployment stops working at retirement.
- ❌ Shipping a preview model to production: preview models get as little as 30 days' notice before a forced upgrade or retirement.

## Checklist

- [ ] Model choice backed by an evaluation on your data, not only benchmarks.
- [ ] Deployment type matches the residency requirement and is recorded in the design.
- [ ] Model and deployment type available in the target region(s), including DR region.
- [ ] TPM allocated per deployment from measured or estimated peak, with headroom; RPM implications checked.
- [ ] Client retries honour `retry-after-ms`, use backoff with jitter, and are not doubled.
- [ ] Callers use Entra ID; no API keys in code or config.
- [ ] Model version pinned in IaC; `versionUpgradeOption` chosen deliberately per environment.
- [ ] Service Health alerts and an owner for retirement notices; replacement evaluation scheduled.
- [ ] Provisioned deployments have a manual migration plan (they are never auto-upgraded).
- [ ] Fine-tuned deployments have hosting cost approved; Developer deployments not used in production.
- [ ] Model router (if used): routing mode and model subset approved; context window of the smallest model checked.

## Sharp edges

- **Data processing location.** Global Standard and Global Batch can process prompts in any Azure region. Symptom: compliance review fails late. Fix: decide residency first, then pick Data Zone or Standard types.
- **Subscription quota is not deployment quota.** Approved quota still yields 429s if the deployment that receives traffic has too little TPM. Rebalance TPM between deployments.
- **Temporary rate-limit reduction.** On Standard deployments, `x-ratelimit-limit-tokens` can be lower than your configured TPM under high regional demand; it usually resolves within hours. Back off; consider PTU for latency-critical paths.
- **Quota increases are not guaranteed** and may be denied when existing quota is unused; allow up to 15 minutes for changes to apply. PTU quota is a limit, not reserved capacity; check regional capacity before deploying.
- **Auto-upgrade changes behaviour.** Standard-family deployments may be upgraded region by region on the published schedule. Pin and test if output format or tone is contractually important.
- **Retirement returns `410 Gone`.** Retirement dates cannot be extended. Provisioned deployments are not upgraded automatically; create the replacement and move traffic first.
- **API status names differ from docs.** In the Models API, `lifecycleStatus == "Deprecating"` means Deprecated and `"Deprecated"` means Retired. Use `deprecation.inference` dates in automation.
- **Model router context window** is the smallest among models in the pool; long prompts fail when routed to a small-context model. Preview router versions `2025-08-07` and `2025-05-19` retire on January 27, 2027; move to `2025-11-18`.
- **Fine-tuned model hosting bills by the hour** on Standard and Global Standard even with no traffic; managed compute bills GPU hours while running. Delete unused deployments.
- **Global training copies data and weights** to the training region; use Standard training when residency matters.

## Related skills

- `azure-ai-apps` — architecture around the model: RAG, gateway, baseline chat.
- `foundry-agents` — agents that use these deployments.
- `foundry-evaluation` — compare models, versions and fine-tunes before switching.
- `foundry-safety-guardrails` — guardrail (RAI policy) per deployment.
- `foundry-observability` — token, latency and utilization metrics and alerts.
- `azure-identity-security` — Entra ID roles and managed identities for callers.
- `azure-iac-bicep` — deployments, capacity and upgrade options as code.
- `azure-observability` — Azure Monitor alerting and Log Analytics.
- `ai-application-security` — security review of how the app uses the model (prompt injection, output handling).

## Reference files

| File | Read it when |
|---|---|
| [references/quota-and-throttling.md](references/quota-and-throttling.md) | Sizing TPM/RPM, reading rate-limit headers, writing retry logic, deciding on PTU |
| [references/lifecycle-and-fine-tuning.md](references/lifecycle-and-fine-tuning.md) | Handling deprecation and retirement, upgrade options per environment, fine-tuning methods, training types and costs |

## Sources

- [Understanding deployment types in Microsoft Foundry Models](https://learn.microsoft.com/azure/foundry/foundry-models/concepts/deployment-types) — deployment types, SKU names, residency, batch discount, choosing.
- [Microsoft Foundry Models overview](https://learn.microsoft.com/azure/foundry/concepts/foundry-models-overview) — catalog categories, billing, support, instant access (preview).
- [Manage Azure OpenAI in Microsoft Foundry Models quota](https://learn.microsoft.com/azure/foundry/openai/how-to/quota) — TPM/RPM, headers, retries, quota requests.
- [What is model router in Microsoft Foundry?](https://learn.microsoft.com/azure/foundry/openai/concepts/model-router) — routing modes, subsets, limits, billing, versions.
- [Foundry Models lifecycle and support policy](https://learn.microsoft.com/azure/foundry/openai/concepts/model-retirements) — lifecycle stages, notice periods, auto-upgrade, `410 Gone`.
- [Model versioning in Microsoft Foundry Models](https://learn.microsoft.com/azure/foundry/foundry-models/concepts/model-versions) — version kinds, upgrade policies, practices.
- [Azure OpenAI working with models](https://learn.microsoft.com/azure/foundry/openai/how-to/working-with-models) — `versionUpgradeOption` via REST and PowerShell.
- [Training in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/fine-tuning/overview) — methods, training types, deployment options.
- [Manage fine-tuning costs](https://learn.microsoft.com/azure/foundry/fine-tuning/cost-management) — hosting and training cost drivers.
- [Microsoft Foundry SDKs](https://learn.microsoft.com/azure/foundry/how-to/develop/sdk-overview) — endpoints, packages, Entra ID token scope, Python and C# samples.
- [Azure AI Projects client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/ai.projects-readme) — `Deployments.GetDeployments`.
- [Monitor model deployments](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/monitor-models) — token and utilization metrics.
