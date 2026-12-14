---
name: foundry-evaluation
description: >-
  Plans and runs evaluations of models and agents in Microsoft Foundry: built-in quality, RAG, agent
  and safety evaluators, custom and rubric evaluators, datasets, cloud evaluation runs with the
  Foundry SDK (Python and C#), local evaluation, continuous evaluation on production traffic, the AI
  Red Teaming Agent, and quality gates in GitHub Actions or azd. Use when the user asks to evaluate,
  test or benchmark a Foundry agent or model, set pass thresholds, red team, or block a release on
  evaluation results.
license: MIT
metadata:
  category: microsoft-foundry
  version: "1.0.0"
  tags: "microsoft-foundry, azure, evaluation, evaluators, llm-as-judge, red-teaming, pyrit, continuous-evaluation, quality-gates, github-actions"
---

# Foundry evaluation

Evaluation in Microsoft Foundry measures the quality, safety and reliability of models and agents with
**evaluators** that score test data, generated responses, simulated conversations or production
traces. The current ("new Foundry") API is OpenAI Evals-compatible: you create an **eval** (data
schema plus testing criteria) and start **runs** against a dataset, a model or an agent. Good work here
starts with a small, representative dataset and explicit pass thresholds, runs the same evaluation on
every change, gates releases on it, and keeps watching production with continuous evaluation and
scheduled red teaming.

## When to use

- Choosing evaluators for a chat app, RAG app or agent, and building the test dataset.
- Running a cloud evaluation from code (Python `azure-ai-projects` 2.x, .NET `Azure.AI.Projects`), the portal or `azd`.
- Comparing two models, prompts or agent versions before switching.
- Adding a quality gate to CI/CD (GitHub Actions or Azure DevOps).
- Setting up continuous evaluation of live agent traffic and scheduled evaluations.
- Running the AI Red Teaming Agent against a model or agent.

## When not to use

- Configuring runtime filters and guardrails: use `foundry-safety-guardrails`.
- Tracing, dashboards and token metrics: use `foundry-observability`.
- Building the agent itself: use `foundry-agents`. Choosing deployments and quota for judge models: use `foundry-models`.
- Provider-neutral evaluation ideas for non-Foundry stacks: use `ai-ml-integration` and `testing-strategies`.

## Core principles

1. **Define "good" before you measure.** Write the task's success criteria and thresholds first; pick evaluators that measure those, not every evaluator available.
2. **AI-assisted evaluators are models.** Judge scores are non-deterministic; use a capable judge deployment with enough TPM, look at explanations, and spot-check samples by hand.
3. **Same dataset, same evaluators, every change.** A regression evaluation is only meaningful when inputs and criteria are fixed and versioned.
4. **Evaluate the whole system, not just the model.** For agents, include tool-use and task evaluators; for RAG, include retrieval and groundedness.
5. **Safety is measured too.** Run risk and safety evaluators and red teaming before release and on a schedule after.
6. **Preview means preview.** Several evaluators (for example Task Adherence, Intent Resolution, Groundedness Pro, Rubric, Custom), monitoring dashboards, the GitHub Action and `azd ai eval` are preview; keep a fallback.

## Workflow

1. **Set prerequisites.** Foundry project, a judge model deployment (a chat GPT model such as `gpt-5-mini`), **Foundry User** on the project for whoever runs evaluations, and for continuous evaluation **Foundry User** for the project's managed identity. Check that the region supports the evaluators you need (risk and safety, rubric generation and cloud red teaming have regional limits).
2. **Pick the scenario.** Existing query-response data, responses generated from a model or agent target, simulated conversations, or production traces converted to a dataset.
3. **Build the dataset.** Start with a modest set of real, representative items plus known hard cases, and grow it from production failures; JSONL, one object per line, field names matching your `data_mapping`. Add `ground_truth` only for evaluators that need it. Version the dataset in the project (`datasets.upload_file` with a version).
4. **Choose evaluators** with the decision guide. Typical sets: chat = Relevance, Coherence, Fluency + safety; RAG = Groundedness, Retrieval, Relevance, Response Completeness; agent = Task Adherence, Intent Resolution, Tool Call Accuracy, Task Completion (or the batched Output Quality / Tool Use Quality) + safety.
5. **Create the eval and run it** (code below). Poll until `completed`, `failed` or `canceled`; read `per_testing_criteria_results` and item-level `label`, `score`, `threshold`.
6. **Set thresholds and gates.** Turn per-criterion `pass_rate` into a gate (for example, fail if any safety criterion has failures or quality pass rate drops below the baseline). Store baseline results with the agent version.
7. **Wire CI.** Use the `microsoft/ai-agent-evals` GitHub Action (preview) for reports, or `azd ai eval ... --fail-on pass-rate=0.8` (preview) for a hard gate, authenticated with OIDC federated credentials.
8. **Red team before release.** Cloud red teaming against the agent in a non-production ("purple") environment; review results by hand; fix with guardrails, instructions or tool limits; rerun.
9. **Monitor in production.** Create a continuous evaluation rule on response completions with an hourly cap, add scheduled evaluations and scheduled red teaming, and alert on drops (`foundry-observability`).
10. **Close the loop.** Turn failing production traces into new dataset items; re-evaluate after each fix.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| You need overall answer quality without references | Coherence, Fluency, Relevance (AI-assisted) | No ground truth needed |
| You have reference answers | Similarity (AI-assisted) or F1/BLEU/ROUGE/METEOR | Measures closeness to expected output |
| RAG answers must stick to sources | Groundedness (1–5, judge model) or Groundedness Pro (preview, pass/fail, no judge deployment) | Detects unsupported claims |
| Retrieval quality is in doubt | Retrieval, Document Retrieval | Separates retrieval failures from generation failures |
| Agent uses tools | Tool Call Accuracy, Tool Selection, Tool Input Accuracy, Tool Output Utilization, Tool Call Success | Pinpoints which part of tool use fails |
| Agent must finish user tasks | Task Completion, Task Adherence, Intent Resolution (preview) | Measures outcome and instruction-following |
| Cost of many judge calls matters | Output Quality / Tool Use Quality batched evaluators (preview) | One judge call covers several metrics |
| Domain-specific success criteria | Rubric evaluator (preview) or custom evaluator | Weighted criteria you define |
| Release gate in CI | `azd ai eval` with `--fail-on` or your own check on `pass_rate` | The GitHub Action reports but does not fail on thresholds |
| Adversarial safety and security testing | AI Red Teaming Agent (cloud for agentic risks) | Automated attack strategies scored by safety evaluators |
| Quick local iteration on a hub-based (classic) project | `azure-ai-evaluation` `evaluate()` (classic docs) | Local runs; cloud evals are the path for new Foundry projects |

## Patterns and anti-patterns

### Evaluate a dataset in the cloud (Python)

```python
# pip install "azure-ai-projects>=2.3.0" azure-identity openai
import os, time
from azure.identity import DefaultAzureCredential
from azure.ai.projects import AIProjectClient
from azure.ai.projects.models import TestingCriterionAzureAIEvaluator
from openai.types.eval_create_params import DataSourceConfigCustom
from openai.types.evals.create_eval_jsonl_run_data_source_param import (
    CreateEvalJSONLRunDataSourceParam, SourceFileID,
)

project = AIProjectClient(endpoint=os.environ["AZURE_AI_PROJECT_ENDPOINT"],
                          credential=DefaultAzureCredential())
client = project.get_openai_client()
judge = os.environ["AZURE_AI_MODEL_DEPLOYMENT_NAME"]

data_id = project.datasets.upload_file(
    name="support-golden", version="3", file_path="./golden.jsonl").id

evaluation = client.evals.create(
    name="support-quality",
    data_source_config=DataSourceConfigCustom(
        type="custom",
        item_schema={"type": "object",
                     "properties": {"query": {"type": "string"}, "response": {"type": "string"}},
                     "required": ["query", "response"]},
    ),
    testing_criteria=[
        TestingCriterionAzureAIEvaluator(
            type="azure_ai_evaluator", name="coherence", evaluator_name="builtin.coherence",
            initialization_parameters={"deployment_name": judge},
            data_mapping={"query": "{{item.query}}", "response": "{{item.response}}"}),
        TestingCriterionAzureAIEvaluator(
            type="azure_ai_evaluator", name="violence", evaluator_name="builtin.violence",
            data_mapping={"query": "{{item.query}}", "response": "{{item.response}}"}),
    ],
)
run = client.evals.runs.create(
    eval_id=evaluation.id, name="pr-1234",
    data_source=CreateEvalJSONLRunDataSourceParam(
        type="jsonl", source=SourceFileID(type="file_id", id=data_id)),
)
while run.status not in ("completed", "failed", "canceled"):
    time.sleep(5)
    run = client.evals.runs.retrieve(run_id=run.id, eval_id=evaluation.id)
if run.status != "completed":
    raise RuntimeError(f"Evaluation run ended in {run.status}: {run.error}")
print(run.report_url)
```

To evaluate an agent instead of stored responses, use a run `data_source` of type
`azure_ai_target_completions` with an `input_messages` template and
`"target": {"type": "azure_ai_agent", "name": "<agent>", "version": "<n>"}`, and map the response
to `{{sample.output_text}}` or `{{sample.output_items}}` (includes tool calls).

### Evaluate an agent (C#)

```csharp
// dotnet add package Azure.AI.Projects
// dotnet add package Azure.AI.Extensions.OpenAI
// dotnet add package Azure.Identity
using System.ClientModel;
using Azure.AI.Projects;

// Uses AIProjectClient projectClient, string judgeDeployment, ProjectsAgentVersion agentVersion.
var evaluationClient = projectClient.ProjectOpenAIClient.GetEvaluationClient();

object[] testingCriteria =
[
    new { type = "azure_ai_evaluator", name = "violence", evaluator_name = "builtin.violence",
          data_mapping = new { query = "{{item.query}}", response = "{{sample.output_text}}" } },
    new { type = "azure_ai_evaluator", name = "task_adherence", evaluator_name = "builtin.task_adherence",
          initialization_parameters = new { deployment_name = judgeDeployment },
          data_mapping = new { query = "{{item.query}}", response = "{{sample.output_items}}" } },
];
using BinaryContent evalBody = BinaryContent.Create(BinaryData.FromObjectAsJson(new
{
    name = "agent-quality",
    data_source_config = new
    {
        type = "custom",
        item_schema = new { type = "object", properties = new { query = new { type = "string" } },
                            required = new[] { "query" } },
        include_sample_schema = true,
    },
    testing_criteria = testingCriteria,
}));
ClientResult evaluation = await evaluationClient.CreateEvaluationAsync(evalBody);
// Read "id" from evaluation.GetRawResponse().Content, then create a run with a data_source of type
// "azure_ai_target_completions" targeting { type = "azure_ai_agent", name = agentVersion.Name }
// via CreateEvaluationRunAsync, and poll GetEvaluationRunAsync until "completed" or "failed".
```

The .NET evaluation surface is protocol-style (`BinaryContent` in, `ClientResult` out); see the
`Azure.AI.Projects` samples under `Evaluations` for the full run and polling code.

### Do and don't

- ✅ Version the dataset and the eval name; record run IDs and `report_url` with each agent version.
- ✅ Give the judge deployment its own TPM; runs stuck in Running usually mean judge throttling.
- ✅ Use inline `file_content` (not `file_id`) when evaluating stored agent responses (`azure_ai_responses`).
- ✅ Review failing items, not only averages; cluster failures and fix the most common pattern first.
- ❌ Gating on a single averaged score; gate per criterion and treat any safety failure as blocking.
- ❌ Evaluating with a judge that is the same small model you are testing.
- ❌ Running red teaming against production endpoints or with production data.
- ❌ Leaving playground evaluators on by default in every project; they are billed by consumption.

## Checklist

- [ ] Success criteria and per-evaluator thresholds written down before the first run.
- [ ] Dataset representative, versioned, free of secrets and unnecessary personal data.
- [ ] Judge model deployment chosen, with capacity; identities have Foundry User.
- [ ] Evaluator set covers quality, task (agent) or retrieval (RAG), and safety.
- [ ] Baseline run stored; comparisons use the same dataset and evaluators.
- [ ] CI gate fails on threshold breaches; runs only for trusted branches with OIDC (no client secrets).
- [ ] Red teaming run (cloud for agentic risks) in a non-production environment; results reviewed by a person.
- [ ] Continuous evaluation rule enabled with `max_hourly_runs`; scheduled evaluation and red teaming configured.
- [ ] Preview features identified, with a fallback if they change.

## Sharp edges

- **Classic vs new SDKs.** `azure-ai-evaluation` with `evaluate()` and evaluator classes is documented under Foundry (classic) and is preview; new Foundry projects use `client.evals` through `azure-ai-projects` 2.x. Local red teaming (`azure-ai-evaluation[redteam]`) is documented as not compatible with the new Foundry portal and SDK.
- **`data_mapping` is case-sensitive** and must match JSONL fields and `item_schema`; mismatches produce data format errors.
- **Non-binary scores are binarized** to pass/fail by a default threshold (for example 3 on 1–5 scales); set thresholds explicitly where the SDK allows.
- **429s during runs** come from the judge deployment's TPM; reduce dataset size or raise quota. 429 on run creation: honour `retry-after`.
- **Red teaming limits.** Text only; agentic risks (prohibited actions, sensitive data leakage, task adherence) only in cloud runs; supported agents are Foundry prompt and container agents with Azure tool calls (not function tools, workflows or non-Foundry agents); cloud red teaming runs in a limited set of regions. Results use generative scoring and can include false positives.
- **The GitHub Action does not fail on thresholds**; it reports scores, confidence intervals and pairwise comparisons. Add a gate step.
- **`pull_request_target` with live evaluation** exposes credentials to forks. Restrict live gates to same-repository PRs or manual dispatch, in a protected environment.
- **Continuous evaluation silently skips** runs beyond `max_hourly_runs` (default 100 per hour) and needs the project managed identity to have Foundry User.

## Related skills

- `foundry-agents` — the agents and versions you evaluate.
- `foundry-models` — judge and candidate model deployments, quota.
- `foundry-safety-guardrails` — fixing what safety evaluation and red teaming find.
- `foundry-observability` — traces as evaluation data, dashboards and alerts.
- `ai-application-security` — threat model and prompt injection defences beyond Foundry tooling.
- `azure-ai-apps` — RAG design that evaluation results feed back into.
- `devops-cicd`, `testing-strategies` — pipeline design and test strategy around the gates.
- `azure-identity-security` — OIDC federated credentials and role assignments.
- `azure-observability` — alert routing and Log Analytics for evaluation and monitoring signals.

## Reference files

| File | Read it when |
|---|---|
| [references/evaluators-and-datasets.md](references/evaluators-and-datasets.md) | Choosing evaluators by category, dataset formats, reading results and thresholds |
| [references/ci-red-teaming-and-monitoring.md](references/ci-red-teaming-and-monitoring.md) | Wiring GitHub Actions or azd gates, running cloud red teaming, setting continuous evaluation rules |

## Sources

- [Evaluation in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/concepts/evaluation-overview) — scenarios and workflow.
- [Built-in evaluators reference](https://learn.microsoft.com/azure/foundry/concepts/built-in-evaluators) — evaluator categories and preview flags.
- [Introduction to cloud evaluation with the Foundry SDK](https://learn.microsoft.com/azure/foundry/how-to/develop/cloud-evaluation) — client setup, prerequisites.
- [Evaluate datasets with the Foundry SDK](https://learn.microsoft.com/azure/foundry/observability/how-to/cloud-evaluation-datasets) — dataset upload, testing criteria, runs.
- [Get cloud evaluation results](https://learn.microsoft.com/azure/foundry/observability/how-to/cloud-evaluation-results) — polling, results, thresholds, troubleshooting.
- [Evaluate your AI agents](https://learn.microsoft.com/azure/foundry/observability/how-to/evaluate-agent) — agent targets, `deployment_name`, `sample.output_items`.
- [Azure AI Projects client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/ai.projects-readme) — `EvaluationClient` agent evaluation sample.
- [How to run an evaluation in GitHub Action](https://learn.microsoft.com/azure/foundry/how-to/evaluation-github-action) — action inputs, OIDC, azd quality gate.
- [Run agent evaluations with the azd CLI (preview)](https://learn.microsoft.com/azure/foundry/observability/how-to/azure-developer-cli-evaluation) — `azd ai eval`, `--fail-on`.
- [AI Red Teaming Agent](https://learn.microsoft.com/azure/foundry/concepts/ai-red-teaming-agent) and [Run AI Red Teaming Agent in the cloud](https://learn.microsoft.com/azure/foundry/how-to/develop/run-ai-red-teaming-cloud) — risk categories, ASR, regions, cloud runs.
- [Run AI Red Teaming Agent locally](https://learn.microsoft.com/azure/foundry/how-to/develop/run-scans-ai-red-teaming-agent) — preview status, compatibility.
- [Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard) — continuous evaluation rules.
- [Local evaluation with the Azure AI Evaluation SDK (classic)](https://learn.microsoft.com/azure/foundry-classic/how-to/develop/evaluate-sdk) — `evaluate()` for classic projects.
- [Observability in generative AI](https://learn.microsoft.com/azure/foundry/concepts/observability) — lifecycle, playground evaluation billing.
