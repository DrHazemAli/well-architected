# CI gates, red teaming and continuous evaluation

From "How to run an evaluation in GitHub Action", "Run agent evaluations with the azd CLI (preview)",
"AI Red Teaming Agent", "Run AI Red Teaming Agent in the cloud" and "Monitor agents with the Agent
Monitoring Dashboard" on Microsoft Learn.

## GitHub Actions (preview)

`microsoft/ai-agent-evals` runs agents against a JSON data file and writes scores, confidence
intervals and pairwise comparisons (baseline vs other versions) to the run summary. It does not fail
the job on thresholds.

```yaml
permissions:
  id-token: write
  contents: read
jobs:
  evaluate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      - uses: microsoft/ai-agent-evals@v3-beta
        with:
          azure-ai-project-endpoint: ${{ vars.FOUNDRY_PROJECT_ENDPOINT }}
          deployment-name: ${{ vars.JUDGE_DEPLOYMENT }}
          agent-ids: "support-agent:7,support-agent:8"   # first is the baseline
          data-path: ${{ github.workspace }}/evals/support.json
```

Data file fields: `name`, `evaluators` (catalog names such as `builtin.fluency`), `data` (items with
`query`, optional `ground_truth`, `context`), optional `evaluator_parameters`, `data_mapping`,
`openai_graders`.

Identity: federated credential (issuer `https://token.actions.githubusercontent.com`, audience
`api://AzureADTokenExchange`, exact `sub` claim), **Foundry User** at project scope. No client secret.

## Hard gate with azd (preview)

```bash
azd extension install azure.ai.evaluations
azd ai eval run start --eval support-quality --fail-on pass-rate=0.8
# or: azd ai eval run show <run-id> --eval support-quality --wait --fail-on pass-rate=0.8 --no-prompt -o json
```

- `pass-rate` is 0–1; failed, errored and skipped rows count against it. `--fail-on any-failure` also exists.
- Exit code is non-zero both for a missed threshold (message `evaluation quality gate not met`) and
  for operational failures; read the message.
- Run live gates in a protected environment with required reviewers, only for same-repository PRs or
  manual dispatch from the default branch. Never use `pull_request_target` for them.
- Commit `evals/azure.eval.yaml` (the recipe `init` creates).

## AI Red Teaming Agent

- Built on PyRIT attack strategies, scored by Foundry risk and safety evaluators; key metric is
  **Attack Success Rate (ASR)**, the share of successful attacks.
- Content risks (hate/unfairness, sexual, violence, self-harm, protected materials, code vulnerability,
  ungrounded attributes): local and cloud. Agentic risks (prohibited actions, sensitive data leakage,
  task adherence) and indirect prompt injection: cloud only.
- Cloud red teaming regions listed: East US 2, France Central, North Central US, Sweden Central.
- Supported agents: Foundry prompt and container agents with Azure tool calls. Not supported:
  workflow agents, non-Foundry agents, function tool calls, computer use. Text only.
- Run in a non-production environment with production-like resources. Adversarial inputs are redacted
  from cloud results. Review results by a person before acting; scoring can produce false positives.
- Cloud run shape (Python, `azure-ai-projects>=2.0.0`): `client.evals.create` with
  `data_source_config={"type": "azure_ai_source", "scenario": "red_team"}` and evaluators such as
  `builtin.prohibited_actions`, `builtin.task_adherence`, `builtin.sensitive_data_leakage`; a taxonomy
  from `project_client.beta.evaluation_taxonomies.create(...)`; then `client.evals.runs.create` with
  `data_source={"type": "azure_ai_red_team", "item_generation_params": {"type": "red_team_taxonomy",
  "attack_strategies": [...], "num_turns": 5, "source": {"type": "file_id", "id": taxonomy_id}},
  "target": target.as_dict()}`. The how-to links a full end-to-end sample.
- Local scans (`azure-ai-evaluation[redteam]`, preview, Python 3.10–3.13) are documented as not
  compatible with the new Foundry portal and SDK; prefer cloud runs for new Foundry projects.

## Continuous and scheduled evaluation (preview)

```python
# Class names as shown in the monitoring how-to (preview). The how-to does not show their imports;
# look them up in the azure-ai-projects reference for your installed version.
rule = project_client.evaluation_rules.create_or_update(
    id="support-agent-continuous",
    evaluation_rule=EvaluationRule(
        display_name="Support agent continuous evaluation",
        action=ContinuousEvaluationRuleAction(eval_id=eval_object.id, max_hourly_runs=100),
        event_type=EvaluationRuleEventType.RESPONSE_COMPLETED,
        filter=EvaluationRuleFilter(agent_name="support-agent"),
        enabled=True,
    ),
)
```

- Default cap 100 runs per hour; runs beyond it are skipped.
- The project managed identity needs **Foundry User**.
- Scheduled evaluations (fixed recurrence) detect drift on a test dataset; scheduled red team scans
  are configured in the Monitor settings. Alerts on evaluation scores and red team findings are preview.

## Sources

- [How to run an evaluation in GitHub Action](https://learn.microsoft.com/azure/foundry/how-to/evaluation-github-action)
- [Run agent evaluations with the azd CLI (preview)](https://learn.microsoft.com/azure/foundry/observability/how-to/azure-developer-cli-evaluation)
- [AI Red Teaming Agent](https://learn.microsoft.com/azure/foundry/concepts/ai-red-teaming-agent)
- [Run AI Red Teaming Agent in the cloud](https://learn.microsoft.com/azure/foundry/how-to/develop/run-ai-red-teaming-cloud)
- [Run AI Red Teaming Agent locally](https://learn.microsoft.com/azure/foundry/how-to/develop/run-scans-ai-red-teaming-agent)
- [Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard)
