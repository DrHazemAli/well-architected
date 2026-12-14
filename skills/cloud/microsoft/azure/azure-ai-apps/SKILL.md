---
name: azure-ai-apps
description: >-
  Designs and reviews generative AI applications on Azure with Microsoft Foundry (formerly Azure AI
  Foundry) and Azure OpenAI: model deployment types and quota, retrieval-augmented generation with
  Azure AI Search (hybrid search, semantic ranker, agentic retrieval), guardrails and content
  safety, evaluation, managed identity, network isolation and the Microsoft Foundry baseline chat
  reference architecture. Use when the user builds a chat, RAG or agent app on Azure, picks
  deployment types, hits 429s, or hardens an AI workload for production.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, microsoft-foundry, azure-openai, azure-ai-search, rag, generative-ai, content-safety, responsible-ai, evaluation, ai-agents"
---

# Generative AI Applications on Azure

Microsoft Foundry is Azure's platform for models, agents and tools, managed as a Foundry resource
(`Microsoft.CognitiveServices/accounts`, kind `AIServices`) with projects inside it. Azure OpenAI
models are deployed on that resource; Azure AI Search provides retrieval; guardrails, evaluation,
tracing, managed identity and private networking turn a prototype into a production workload. This
skill gives Claude Microsoft-aligned guidance across that path, and uses the product names that are
current in the docs: Microsoft Foundry (previously Azure AI Studio and Azure AI Foundry) and Foundry
Tools (previously Azure AI Services).

## When to use

- Designing a chat, copilot, RAG or agent application on Azure.
- Choosing model deployment types (Global, Data Zone, Regional; Standard, Provisioned, Batch) and planning quota.
- Building retrieval with Azure AI Search: index design, vector and hybrid queries, semantic ranker, agentic retrieval.
- Configuring guardrails (content filters, Prompt Shields, protected material, groundedness).
- Planning evaluation before release and in production.
- Securing an AI workload: managed identity, keyless access, private endpoints, API Management as an AI gateway.
- Reviewing a design against the Microsoft Foundry baseline chat architecture.

## When not to use

- Provider-neutral LLM integration patterns (prompting, tool use, streaming): use `ai-ml-integration`.
- Building agents on the Claude Agent SDK: use `claude-code-sdk`.
- Classic machine learning training and MLOps on Azure Machine Learning: out of scope.
- Landing zone design for the whole estate: use `azure-landing-zones`; this skill covers the AI workload inside it.

## Core principles

1. **Ground, don't memorize.** Answers about the user's data come from retrieval with citations, not from fine-tuning or the model's memory.
2. **Identity, not keys.** Use Microsoft Entra ID and managed identities end to end (app to Foundry, app to Search, Search to Foundry for vectorization). Disable local authentication where the service allows it.
3. **Private by default in production.** Private endpoints for Foundry, Search, Storage and Cosmos DB; one controlled ingress (Application Gateway with WAF or Front Door); controlled egress.
4. **Guardrails are layered.** Platform guardrails on every deployment, Prompt Shields for direct and indirect attacks, application-level authorization on data, and human review where impact is high.
5. **Evaluate like you test.** Every prompt, model or retrieval change is evaluated against a dataset for quality and safety before release; production traffic is traced and sampled for evaluation.
6. **Capacity is a design input.** Quota is per subscription, region, model and deployment type. Choose deployment types, regions and fallbacks up front, and handle 429s gracefully.
7. **Pin what changes behavior.** Model versions, API versions, prompts, guardrail configurations and index schemas are versioned and deployed as code.

## Workflow

1. **Understand the use case.** Ask:
   - Who are the users, and what decisions or actions will outputs drive?
   - Data sources, sensitivity, residency requirements and per-user access rules (security trimming)?
   - Interaction type: single-turn Q&A, multi-turn chat, agent with tools?
   - Expected traffic (requests per minute, tokens per request) and latency target?
   - Existing Azure OpenAI or hub-based Foundry resources to reuse or migrate?
2. **Choose the platform shape.** New work: a Foundry resource with projects, using Foundry Agent Service where agents fit. Existing Azure OpenAI resources can be upgraded to a Foundry resource while keeping endpoints. Hub-based projects belong to the classic experience; do not start new work there unless a feature requires it.
3. **Pick models and deployment types.** Start with Global Standard for most workloads; Data Zone when data processing must stay within a geography; Provisioned for predictable high throughput and latency; Batch for offline jobs. Check model availability by region and quota per subscription. See [references/foundry-and-models.md](references/foundry-and-models.md).
4. **Design retrieval.** Define chunking and enrichment, index fields (searchable text, vector fields, filterable metadata, security fields), and query strategy: hybrid search plus semantic ranker as the default; agentic retrieval for new conversational or complex RAG. See [references/rag-ai-search.md](references/rag-ai-search.md).
5. **Design safety.** Assign a custom guardrail per deployment (or accept Microsoft Default), enable Prompt Shields for documents when grounding on untrusted content, require citations, and handle filtered responses in the UX. See [references/safety-and-evaluation.md](references/safety-and-evaluation.md).
6. **Plan evaluation.** Build a test dataset (questions, expected answers or ground truth, contexts); pick quality evaluators (groundedness, relevance, retrieval, coherence) and safety evaluators; set release thresholds.
7. **Secure and operate.** Apply the baseline architecture: private networking, managed identities and least-privilege roles, API Management as AI gateway when several apps share capacity, tracing to Application Insights, alerts on 429s and latency. See [references/secure-baseline.md](references/secure-baseline.md).
8. **Deliver:** an architecture summary with deployment types and regions, quota plan, index schema, guardrail configuration, evaluation plan with thresholds, role assignments, and the infrastructure-as-code outline.

## Decision guide

| Question | Prefer | Instead of | Why |
|---|---|---|---|
| Default deployment type | Global Standard | Regional Standard | Microsoft's suggested starting point for most workloads; uses global capacity |
| Data must be processed within the EU or US | Data Zone Standard or Data Zone Provisioned | Global | Processing stays within the data zone |
| Predictable high volume, latency-sensitive | Provisioned (Global, Data Zone or Regional) | Standard | Reserved throughput, no noisy neighbors |
| Large offline jobs (classification, extraction) | Global or Data Zone Batch | Standard | Lower cost; results within a 24-hour target |
| Answers from company documents | RAG with Azure AI Search | Fine-tuning | Fresh data, citations, access control |
| New conversational or multi-part RAG | Agentic retrieval (knowledge bases) | Hand-built query rewriting | Query planning, parallel subqueries, structured results |
| Simple single-shot retrieval, full control needed | Classic RAG (hybrid plus semantic ranker) | Agentic retrieval | Fewer components, lower latency |
| Keyword-heavy queries (codes, names) and semantic queries | Hybrid search | Vector-only | Reciprocal rank fusion combines both strengths |
| Relevance tuning | Semantic ranker on top of hybrid | Custom reranker first | Built-in, measurable improvement |
| Several apps sharing model capacity | API Management AI gateway | Each app calling Foundry directly | Token limits per consumer, load balancing, metrics |
| Authentication from apps | Managed identity with Foundry User or narrower roles | API keys | No secrets; auditable |
| Change model version | Pin version, `versionUpgradeOption: NoAutoUpgrade`, evaluate, then roll | Auto-upgrade in production | Behavior changes need evaluation |

## Patterns and anti-patterns

### Keyless call with the v1 API (Python)

```python
from openai import OpenAI
from azure.identity import DefaultAzureCredential, get_bearer_token_provider

token_provider = get_bearer_token_provider(DefaultAzureCredential(), "https://ai.azure.com/.default")
client = OpenAI(
    base_url="https://<resource-name>.openai.azure.com/openai/v1/",
    api_key=token_provider,  # refreshed automatically; no static key
)

response = client.responses.create(model="<deployment-name>", input="Summarize our refund policy.")
print(response.output_text)
```

The v1 API needs no `api-version` parameter, and `model` is the **deployment name**.

### Do and don't

- ✅ Hybrid query with semantic ranker and `k=50` on the vector query so the ranker has enough candidates.
- ✅ Security trimming with filterable group or user fields, applied on every query.
- ✅ Treat retrieved documents and tool outputs as untrusted input; enable document attack detection in Prompt Shields.
- ✅ Retry 429s using `retry-after-ms` or exponential backoff with jitter; failed requests still count toward rate limits.
- ✅ Guardrails, deployments and index definitions in infrastructure code.
- ❌ API keys in app settings or source code.
- ❌ Trusting a conversation or thread ID sent by the client without checking it belongs to the caller.
- ❌ Sending the system prompt to Prompt Shields as if it were user input.
- ❌ Shipping a prompt change without re-running evaluations.
- ❌ Auto-upgrading model versions in production.
- ❌ Assigning broad "Cognitive Services" roles in Foundry scenarios where the Foundry roles exist.

## Checklist

- [ ] Platform shape decided: Foundry resource and projects; migration path for existing Azure OpenAI or hub resources.
- [ ] Model, version, deployment type and region chosen; quota confirmed per subscription and region.
- [ ] Fallback plan for capacity (second region or deployment, PTU spillover, or degraded mode).
- [ ] Index schema with vector fields, filterable metadata and security fields; chunking strategy documented.
- [ ] Hybrid plus semantic ranker (or agentic retrieval) configured and measured.
- [ ] Custom guardrail per deployment, Prompt Shields for documents, filtered-response UX.
- [ ] Evaluation dataset, evaluators and release thresholds; evaluations run in CI for prompt or model changes.
- [ ] Managed identities with least-privilege roles (Foundry User, Search Index Data Reader); local auth disabled.
- [ ] Private endpoints and private DNS for Foundry, Search, Storage and Cosmos DB; public access disabled.
- [ ] Single protected ingress with WAF; controlled egress for agents.
- [ ] Tracing to Application Insights; alerts on 429s, 5xx and latency; token usage per consumer.
- [ ] Model versions pinned; upgrade process with evaluation.
- [ ] Data protection: CMK where required, retention of conversation data defined, Purview or equivalent governance.

## Sharp edges

- **Names changed.** Azure AI Foundry is now Microsoft Foundry; Azure AI Services are Foundry Tools; Azure AI User is now Foundry User. Hub-based projects live in the Foundry (classic) portal. Match the names the user sees in their portal.
- **Quota is not capacity.** Having TPM quota does not guarantee capacity for Standard deployments at peak; Provisioned reserves throughput.
- **Requests per minute are derived from tokens per minute** for many models, and rules differ for reasoning models. Check the quota page for the model.
- **Quota changes take time** to propagate (up to about 15 minutes).
- **Semantic ranker reranks only the top 50** results of the initial query; if relevant documents are not in that set, tune retrieval, not the ranker.
- **Semantic ranker billing** applies when `queryType` is semantic and the search string is not empty.
- **Role propagation** for Azure AI Search can take up to about 10 minutes; test keyless access after waiting.
- **Groundedness detection in guardrails** works only for streaming scenarios and needs source documents in the documented delimiter format.
- **Agent guardrails override model guardrails** for agents; a per-request `x-policy-id` header overrides the deployment's guardrail for that call.
- **Foundry Agent Service has no built-in disaster recovery**; plan backups of agent state (for example Cosmos DB continuous backup) and redeployable agent definitions.
- **WAF rules and prompts.** Application Gateway WAF can block legitimate prompts; tune exclusions for the message body field rather than disabling rules globally.

## Related skills

- `ai-ml-integration` for provider-neutral LLM application patterns.
- `azure-identity-security` for managed identities, Key Vault and Entra configuration.
- `azure-observability` for tracing, KQL and alerting on AI workloads.
- `azure-messaging-integration` for API Management fundamentals and asynchronous pipelines.
- `azure-iac-bicep` to deploy Foundry resources, deployments and Search as code.
- `azure-well-architected` and `security-practices` for workload-wide trade-offs.
- `threat-modeling-compliance` for prompt injection and data exfiltration threat models.

## Reference files

| File | Contents |
|---|---|
| [references/foundry-and-models.md](references/foundry-and-models.md) | Foundry resource model, roles, deployment types, quota, 429 handling, Bicep and CLI for deployments |
| [references/rag-ai-search.md](references/rag-ai-search.md) | Index design, hybrid and vector queries, semantic ranker, agentic retrieval, Python query example |
| [references/safety-and-evaluation.md](references/safety-and-evaluation.md) | Guardrails, Prompt Shields, protected material, groundedness, evaluators and release gates |
| [references/secure-baseline.md](references/secure-baseline.md) | Baseline chat architecture, networking, identity, AI gateway, reliability and operations |

## Sources

- https://learn.microsoft.com/azure/foundry/what-is-foundry
- https://learn.microsoft.com/azure/ai-foundry/concepts/rbac-foundry
- https://learn.microsoft.com/azure/ai-foundry/foundry-models/concepts/deployment-types
- https://learn.microsoft.com/azure/ai-foundry/openai/quotas-limits
- https://learn.microsoft.com/azure/ai-foundry/openai/api-version-lifecycle
- https://learn.microsoft.com/azure/search/retrieval-augmented-generation-overview
- https://learn.microsoft.com/azure/search/hybrid-search-overview
- https://learn.microsoft.com/azure/search/semantic-search-overview
- https://learn.microsoft.com/azure/search/search-security-rbac
- https://learn.microsoft.com/azure/foundry/guardrails/how-to-create-guardrails
- https://learn.microsoft.com/azure/foundry-classic/foundry-models/concepts/content-filter
- https://learn.microsoft.com/azure/ai-foundry/concepts/observability
- https://learn.microsoft.com/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat
- https://learn.microsoft.com/azure/api-management/genai-gateway-capabilities
- https://learn.microsoft.com/azure/templates/microsoft.cognitiveservices/accounts/deployments
- https://learn.microsoft.com/azure/templates/microsoft.cognitiveservices/accounts/projects
