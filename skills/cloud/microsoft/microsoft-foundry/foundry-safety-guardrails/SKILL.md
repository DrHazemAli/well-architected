---
name: foundry-safety-guardrails
description: >-
  Configures and tunes safety guardrails in Microsoft Foundry: guardrail controls (content filters) for
  models and agents, harm severity blocking levels, Prompt Shields for jailbreak and indirect attacks,
  spotlighting, groundedness, protected material, PII, blocklists, and the Azure AI Content Safety API
  for apps outside Foundry. Use when the user sets up content filters or guardrails, sees false
  positives or blocked responses, defends against prompt injection, or needs responsible AI controls.
license: MIT
metadata:
  category: microsoft-foundry
  version: "1.0.0"
  tags: "microsoft-foundry, azure, guardrails, content-filters, prompt-shields, jailbreak, prompt-injection, content-safety, blocklists, responsible-ai"
---

# Foundry safety guardrails

In Microsoft Foundry a **guardrail** is a named collection of **controls**. Each control names a risk
(for example violence, user prompt attacks, indirect attacks, protected material, PII), the
**intervention points** to scan (user input, tool call, tool response, output) and an **action**
(annotate, or annotate and block). Guardrails are assigned to model deployments and to agents; under
the hood they are RAI policy resources. Good work here keeps the default protections, adds the
controls the threat model calls for, tunes thresholds with data instead of switching protections off,
and backs runtime filtering with application-level controls.

## When to use

- Creating or reviewing a guardrail for a model deployment or a Foundry agent.
- Choosing blocking levels for hate, sexual, violence and self-harm.
- Defending against jailbreaks and indirect prompt injection in documents and tool results.
- Handling false positives without weakening safety for everyone.
- Adding term blocklists, protected material checks or PII detection.
- Moderating content for apps or agents outside Foundry with Azure AI Content Safety.

## When not to use

- Measuring safety (evaluators, red teaming): use `foundry-evaluation`.
- Threat modelling and secure design of the whole LLM application: use `ai-application-security`.
- Identity, network isolation and key management: use `azure-identity-security`.
- Agent tool permissions and approvals: use `foundry-agents`.

## Core principles

1. **Defaults stay on.** Models get the `Microsoft.DefaultV2` guardrail unless you assign another. Default guardrails cannot be edited; create a custom one when you need changes.
2. **Defence in depth.** Guardrails classify content; they do not decide whether an action is authorized. Combine them with least-privilege tools, approvals for risky actions, output validation and human review.
3. **Separate trust levels.** System prompt in the `system` role; user text as user input; documents, emails, web pages and tool results as third-party content scanned for indirect attacks.
4. **Tune with evidence.** Measure false positives and negatives on representative data, then adjust levels per category and intervention point; prefer annotate-and-log over disabling.
5. **Agents need their own guardrail.** An agent guardrail fully overrides the model's; without one the agent inherits the model deployment's guardrail. Agent guardrails are in preview.
6. **Classifiers are signals, not verdicts.** A "safe" result does not mean factual, grounded, compliant or appropriate for your task.

## Workflow

1. **Inventory the surfaces.** List deployments and agents, who talks to them, which data sources and tools feed them, and which outputs reach users or other systems.
2. **Map risks to controls** with the decision guide: core harms, user prompt attacks, indirect attacks, protected material (text and code), PII (preview), task adherence (preview), groundedness (preview, models only).
3. **Create a custom guardrail** in the Foundry portal (**Build > Guardrails > Create Guardrail**): add controls, choose intervention points and actions, assign to models and agents, review and create. Requires **Foundry Account Owner** or higher on the resource. For IaC, manage the RAI policy resource and set `raiPolicyName` on deployments (see `azure-iac-bicep`).
4. **Enable indirect attack detection** (off by default) wherever documents or tool output enter the prompt; for agents add the tool response intervention point (preview). Consider spotlighting (preview, Chat Completions only) for untrusted documents.
5. **Add blocklists** for terms that must never pass regardless of classifier scores (product codenames, slurs specific to your domain). Allow about 5 minutes after edits before testing.
6. **Test in a non-production deployment** ("Try in Playground"); assignment takes effect immediately. Run safety evaluators and red teaming (`foundry-evaluation`).
7. **Handle filter outcomes in the app.** Detect blocked prompts and completions, show a safe message, log annotations (not raw harmful content), and never retry the same blocked input blindly.
8. **Tune.** For false positives switch a control to annotate temporarily, review which categories and severities trigger, then set the level; for document attacks consider exempting trusted internal sources rather than disabling detection.
9. **Govern.** Keep guardrail definitions in source control, review changes like code, and re-run evaluation after every change. Track retirements (groundedness detection preview retires April 30, 2027).

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| General chat or agent | Keep core harm controls at the default level on input and output | Proven baseline; levels are per category |
| Users can paste arbitrary text | User prompt attack (jailbreak) detection on user input | On by default; catches attempts to bypass instructions |
| RAG, email, web or tool content reaches the model | Indirect attack detection on documents / tool responses | Off by default; catches instructions hidden in data |
| Untrusted documents and you use Chat Completions | Spotlighting (preview) | Marks documents as lower trust; adds tokens and may hit size limits |
| Code generation for customers | Protected material for code | Flags code matching known public GitHub repositories |
| Long-form text generation | Protected material for text | Flags lyrics, articles, recipes and similar known text |
| Answers must stay grounded in sources | Groundedness evaluators plus app-side checks | Groundedness detection (preview) retires April 30, 2027 |
| Personal data must not leak in outputs | PII control (preview) plus data minimization | Classifier is a backstop, not a data protection design |
| Model or agent hosted outside Foundry, or multiple platforms | Azure AI Content Safety API | Same classifiers, called from your code |
| Exact terms must always block | Custom blocklist | Deterministic match independent of severity |
| One call needs a stricter policy | Request-time guardrail via `x-policy-id` header | Overrides the deployment's guardrail for that request (not for image input) |

## Patterns and anti-patterns

### Moderate text with a blocklist via Azure AI Content Safety (Python)

```python
# pip install azure-ai-contentsafety azure-identity
from azure.identity import DefaultAzureCredential
from azure.ai.contentsafety import BlocklistClient, ContentSafetyClient
from azure.ai.contentsafety.models import (
    AddOrUpdateTextBlocklistItemsOptions, AnalyzeTextOptions, TextBlocklist,
    TextBlocklistItem, TextCategory,
)

endpoint = "https://<content-safety-resource>.cognitiveservices.azure.com/"
credential = DefaultAzureCredential()
blocklists = BlocklistClient(endpoint, credential)
safety = ContentSafetyClient(endpoint, credential)

blocklists.create_or_update_text_blocklist(
    blocklist_name="internal-codenames",
    options=TextBlocklist(blocklist_name="internal-codenames", description="Unreleased names"),
)
blocklists.add_or_update_blocklist_items(
    blocklist_name="internal-codenames",
    options=AddOrUpdateTextBlocklistItemsOptions(
        blocklist_items=[TextBlocklistItem(text="project-falcon")]),
)

result = safety.analyze_text(AnalyzeTextOptions(
    text=user_text, blocklist_names=["internal-codenames"], halt_on_blocklist_hit=False))
blocked = bool(result.blocklists_match) or any(
    c.severity is not None and c.severity >= 4 for c in result.categories_analysis)
```

### Same in C#

```csharp
// dotnet add package Azure.AI.ContentSafety
// dotnet add package Azure.Identity
using Azure;
using Azure.AI.ContentSafety;
using Azure.Core;
using Azure.Identity;

Uri endpoint = new("https://<content-safety-resource>.cognitiveservices.azure.com/");
DefaultAzureCredential credential = new();
BlocklistClient blocklists = new(endpoint, credential);
ContentSafetyClient safety = new(endpoint, credential);

await blocklists.CreateOrUpdateTextBlocklistAsync(
    "internal-codenames", RequestContent.Create(new { description = "Unreleased names" }));
await blocklists.AddOrUpdateBlocklistItemsAsync(
    "internal-codenames",
    new AddOrUpdateTextBlocklistItemsOptions(new[] { new TextBlocklistItem("project-falcon") }));

AnalyzeTextOptions request = new(userText) { HaltOnBlocklistHit = false };
request.BlocklistNames.Add("internal-codenames");
Response<AnalyzeTextResult> response = await safety.AnalyzeTextAsync(request);

bool blocked = response.Value.BlocklistsMatch?.Count > 0
    || response.Value.CategoriesAnalysis.Any(c => c.Severity >= 4);
```

The severity cut-off (4 here) is an example; text severities run 0–7 (or 0/2/4/6 in the trimmed
scale). Pick it from your own evaluation. The identity needs **Cognitive Services User** on the
Content Safety resource.

### Do and don't

- ✅ Put the system prompt in the `system` role, never in `userPrompt` or `documents` (causes false positives).
- ✅ Scan tool responses and retrieved documents for indirect attacks before the model acts on them.
- ✅ Log category, severity and intervention point; keep raw flagged content out of general logs.
- ✅ Give a clear, non-revealing message to users when content is blocked.
- ❌ Turning a control off to fix one false positive; tune that category or intervention point instead.
- ❌ Assuming the model's guardrail protects an agent's tool calls; assign an agent guardrail.
- ❌ Relying on Prompt Shields alone for prompt injection; also restrict tools, require approvals and validate outputs.
- ❌ Treating "not detected" as "benign": Prompt Shields do not judge harm, accuracy or grounding.

## Checklist

- [ ] Every deployment and agent has an intentional guardrail (custom or default), recorded in IaC or docs.
- [ ] Core harm levels chosen per category and intervention point, with evaluation evidence.
- [ ] User prompt attack detection on; indirect attack detection on for any document or tool content.
- [ ] Agents have their own guardrail with tool call / tool response points where tools touch untrusted data.
- [ ] Protected material (text and code) enabled where the app generates publishable content or code.
- [ ] Blocklists owned, reviewed and versioned.
- [ ] App handles blocked prompts and completions gracefully and logs annotations without raw content.
- [ ] Safety evaluators and red teaming re-run after every guardrail change.
- [ ] No request for modified content filtering without a documented use case and approval.
- [ ] Added latency (roughly 50–100 ms per intervention point) included in the latency budget.

## Sharp edges

- **Agent guardrail overrides, it does not merge.** A model at High for violence and an agent guardrail at Low means the agent is scanned at Low, and tool calls are not scanned for violence unless the agent guardrail includes them.
- **Preview risks may not apply to agents.** Spotlighting and groundedness work for models only; preview controls added to an agent guardrail that agents do not support have no effect.
- **Annotate-only is models only.** Agents support annotate-and-block. Annotation-only for core harms on outputs, and turning output filtering off, require approval for modified guardrails.
- **Core harm levels do not change Prompt Shields sensitivity.** Configure attack detection separately.
- **Spotlighting costs.** Base-64 encoding increases document tokens, can exceed input limits, and the model may mention the encoding.
- **Language coverage.** Prompt Shields and harm classifiers are trained mainly on English (harm classifiers on eight languages); protected material, groundedness and custom categories (standard) are English only. Test non-English traffic.
- **Protected material for code** only knows GitHub code up to April 6, 2023.
- **Blocklist edits take about 5 minutes** to apply; tests run immediately after edits give misleading results.
- **Content Safety rate limits.** S0 allows 1000 requests per 10 seconds for moderation, Prompt Shields and protected material; groundedness (preview) 50 RPS. Batch or cache checks for high-volume pipelines.
- **Retirements.** Groundedness detection (preview), multimodal analysis (preview) and custom categories (rapid, preview) retire April 30, 2027.

## Related skills

- `ai-application-security` — prompt injection threat model, tool authorization, output handling.
- `foundry-agents` — agent tools, approvals and identities.
- `foundry-evaluation` — safety evaluators and red teaming to measure guardrail effect.
- `foundry-models` — deployments the guardrails are attached to.
- `foundry-observability` — logging annotations and alerting on blocks.
- `azure-identity-security` — roles for guardrail management and Content Safety access.
- `azure-ai-apps` — where content safety sits in the overall AI architecture.
- `azure-observability` — alerts and log retention for guardrail annotations.

## Reference files

| File | Read it when |
|---|---|
| [references/controls-and-tuning.md](references/controls-and-tuning.md) | You need the full risk/intervention-point matrix, severity levels, Prompt Shields request fields, or a tuning playbook for false positives |

## Sources

- [Guardrails and controls overview in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/guardrails/guardrails-overview) — controls, risks, intervention points, actions, inheritance, preview status.
- [How to configure guardrails and controls](https://learn.microsoft.com/azure/foundry/guardrails/how-to-create-guardrails) — portal steps, roles, `x-policy-id`, RAI policy, testing, latency.
- [Prompt Shields in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/openai/concepts/content-filter-prompt-shields) — user prompt vs document attacks, spotlighting, limits.
- [Harm categories and severity levels](https://learn.microsoft.com/azure/foundry/openai/concepts/content-filter-severity-levels) — severities and blocking levels.
- [What is Azure AI Content Safety?](https://learn.microsoft.com/azure/ai-services/content-safety/overview) — features, status, rate limits, languages, Entra ID, when to use.
- [Protected material detection](https://learn.microsoft.com/azure/ai-services/content-safety/concepts/protected-material) — text and code detection scope.
- [Azure AI Content Safety client library for Python](https://learn.microsoft.com/python/api/overview/azure/ai-contentsafety-readme) — clients, blocklists, analyze text.
- [Azure AI Content Safety client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/ai.contentsafety-readme) — clients, blocklists, analyze text.
