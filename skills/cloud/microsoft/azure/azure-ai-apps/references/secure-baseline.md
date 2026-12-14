# Secure baseline for AI applications

This file summarizes the **Baseline Microsoft Foundry chat reference architecture** in the Azure
Architecture Center, which builds on the basic Foundry chat architecture. Use it as the review
checklist for production chat and agent workloads. Older Architecture Center articles for Azure
OpenAI end-to-end chat and the Azure OpenAI landing zone baseline also exist; prefer the Foundry
baseline for new designs.

## Architecture at a glance

```text
Users ─► Application Gateway (WAF) ─► App Service (chat UI and API, managed identity)
                                         │ private endpoints
                                         ▼
                              Microsoft Foundry resource
                              ├─ project with Foundry Agent Service (standard setup)
                              ├─ model deployments (Data Zone or Global)
                              └─ connections (project level)
                                         │
              ┌──────────────────────────┼───────────────────────────┐
              ▼                          ▼                           ▼
        Azure Cosmos DB            Azure Storage               Azure AI Search
     (agent threads/state)      (files)                    (knowledge)

Egress from the agent subnet ─► Azure Firewall (allow-listed destinations)
Private DNS zones, Key Vault, Application Insights / Log Analytics, Azure Policy, Defender
```

## Networking

- **Only the ingress is public:** Application Gateway with WAF in front of the app; everything else reached through private endpoints with public network access disabled.
- **Private DNS zones** for Foundry, including `privatelink.services.ai.azure.com`, `privatelink.openai.azure.com` and `privatelink.cognitiveservices.azure.com`, plus the zones for Search, Storage, Cosmos DB and Key Vault.
- **Agent egress:** inject Foundry Agent Service into your virtual network (a subnet delegated to `Microsoft.App/environments`) and route egress through Azure Firewall with allow-listed destinations. Do not apply TLS inspection to agent traffic.
- **WAF tuning:** chat prompts can trigger WAF rules; add targeted exclusions for the message body field instead of disabling rule groups.
- Alternatives: a Foundry managed virtual network instead of bring-your-own VNet, where its feature set fits.

## Identity and access

- Managed identity for the app; Foundry User role (or narrower, such as Foundry Agent Consumer for agent-only callers) at the right scope.
- Disable local authentication on Foundry, Search, Storage and Cosmos DB; enforce with Azure Policy.
- Search Index Data Reader for query identities; Search Index Data Contributor only for indexing pipelines.
- Project-level connections so each project sees only its own data sources.
- **Do not trust client-supplied conversation or thread IDs.** Map them to the authenticated user server-side to avoid broken object-level authorization (BOLA).
- Create projects and connections through infrastructure code, not ad hoc in the portal.
- A dedicated Foundry resource per production workload limits blast radius and simplifies access reviews.

## Data protection

- Customer-managed keys where required: Key Vault in the same region with soft delete and purge protection, and the Key Vault Crypto User role for the resource's identity.
- Microsoft Purview (or equivalent) for data governance over grounding data and conversation history.
- Define retention for agent threads, files and logs; telemetry may contain prompts and completions.

## Reliability

- Data Zone (or Global) deployments for multi-datacenter availability of inference.
- Zone redundancy for Cosmos DB, zone-redundant or geo-zone-redundant storage, and at least three replicas for Azure AI Search to support high availability for queries and indexing.
- Foundry Agent Service has no built-in disaster recovery: enable Cosmos DB continuous backup (point-in-time restore) and keep agent definitions in source control so you can redeploy.
- Consumption deployments share capacity; Provisioned deployments isolate you from noisy neighbors. Monitor 429 and 503 responses and plan a fallback.

## AI gateway with API Management

Put API Management in front of model endpoints when several apps or teams share capacity:

| Capability | Policy or feature |
|---|---|
| Token limits per consumer | `llm-token-limit` (tokens per minute or quota per counter key) |
| Token usage metrics | `llm-emit-token-metric` to Azure Monitor with custom dimensions |
| Semantic caching | `llm-semantic-cache-lookup` and `llm-semantic-cache-store` with Azure Managed Redis or a RediSearch-compatible cache |
| Load balancing and failover | Backend pools: round-robin, weighted, priority-based, session-aware; circuit breaker honoring `Retry-After` |
| Content safety at the gateway | `llm-content-safety` |
| Keyless backend calls | Managed identity from API Management to Foundry |

Example token limit:

```xml
<llm-token-limit counter-key="@(context.Subscription.Id)"
    tokens-per-minute="500" estimate-prompt-tokens="false" remaining-tokens-variable-name="remainingTokens">
</llm-token-limit>
```

## Operations

- Trace agents and model calls with OpenTelemetry to Application Insights (Microsoft Agent Framework and Foundry tracing integrate with Azure Monitor).
- Alert on 429s, 5xx, latency percentiles and token consumption; track cost per consumer.
- Pin model versions with `versionUpgradeOption: NoAutoUpgrade`; upgrade through evaluation.
- Manage guardrail configurations per deployment as code.
- Use Microsoft Defender for Cloud plans relevant to AI services and the supporting resources.
- Keep an automated test suite that accounts for nondeterministic outputs.
- Set output token limits to bound cost and latency.
