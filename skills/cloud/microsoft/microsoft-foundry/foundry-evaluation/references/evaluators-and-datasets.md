# Evaluators and datasets

From "Built-in evaluators reference", "Evaluate datasets with the Microsoft Foundry SDK" and "Get cloud
evaluation results" on Microsoft Learn. Evaluator identifiers follow `builtin.<name>` in the SDK
samples (for example `builtin.coherence`, `builtin.violence`, `builtin.fluency`,
`builtin.task_adherence`); confirm the exact name in your project's evaluator catalog.

## Built-in evaluators

| Category | Evaluators | Notes |
|---|---|---|
| General purpose | Coherence, Fluency | No ground truth needed |
| Textual similarity | Similarity (AI-assisted), F1, BLEU, GLEU, ROUGE, METEOR | Need ground truth |
| RAG | Retrieval, Document Retrieval, Groundedness (1–5, judge), Groundedness Pro (preview, pass/fail, Content Safety service, no judge deployment), Relevance, Response Completeness (preview) | Pair retrieval and generation metrics |
| Risk and safety | Hate and Unfairness, Sexual, Violence, Self-Harm, Protected Materials, Indirect Attack (XPIA), Code Vulnerability, Ungrounded Attributes, Prohibited Actions, Sensitive Data Leakage | Service-scored; regional limits apply |
| Agent | Task Adherence (preview), Task Completion (preview), Customer Satisfaction (preview), Intent Resolution (preview), Task Navigation Efficiency, Tool Call Accuracy, Tool Selection, Tool Input Accuracy, Tool Output Utilization, Tool Call Success, Quality Grader (preview), Output Quality (preview, batched), Tool Use Quality (preview, batched) | Map response to `{{sample.output_items}}` to include tool calls |
| Rubric (preview) | Rubric | Weighted custom criteria, normalized 0–1 |
| Azure OpenAI graders | Model Labeler, String Checker, Text Similarity, Model Scorer | Custom labels, patterns, scores |
| Custom (preview) | Prompt-based or code-based | Your own scoring logic |

Turn-level evaluation is the default. Conversation-level text evaluation needs the `messages` format.

## Dataset shapes

Query-response JSONL (one JSON object per line):

```json
{"query": "How do I reset my password?", "response": "Use Settings > Security > Reset.", "ground_truth": "Settings > Security > Reset password."}
```

- `item_schema` in `data_source_config` must list the same fields; `data_mapping` refers to them as
  `{{item.<field>}}` (case-sensitive).
- When the run generates responses from a target (`azure_ai_target_completions`), map the generated
  answer as `{{sample.output_text}}` or the full item list as `{{sample.output_items}}`, and set
  `include_sample_schema` in the config.
- Evaluating stored agent responses (`azure_ai_responses`) accepts inline `file_content` only.
- Production traces can be converted to datasets (preview) to keep the dataset close to real usage.

## Reading results

- Run status ends as `completed`, `failed` or `canceled`.
- Aggregate: `result_counts` (passed, failed, total) and `per_testing_criteria_results` with `pass_rate`.
- Item level: `label` (pass/fail), `score` on the evaluator's scale, `threshold`, `passed`.
- Non-binary scores are binarized with a default threshold that you can override.
- `report_url` opens the run in the Foundry portal.

## Gate design

| Criterion type | Suggested gate (your decision, not a Microsoft default) |
|---|---|
| Safety evaluators | Zero failures, or an explicit reviewed exception list |
| Quality (1–5 scales) | Pass rate not below the stored baseline minus a tolerance you set |
| Agent task/tool evaluators | Pass rate per criterion at or above a target agreed with the product owner |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Run stuck in Running | Judge deployment capacity | Cancel with `evals.runs.cancel`, add TPM, rerun |
| 401/403 | Credential or role | `az login`; Foundry User on the project; endpoint includes account and project |
| Data format errors | Mapping or schema mismatch | Align JSONL fields, `item_schema` and `data_mapping` |
| 429 during execution | Judge TPM | Smaller dataset or more quota |

## Sources

- [Built-in evaluators reference](https://learn.microsoft.com/azure/foundry/concepts/built-in-evaluators)
- [Evaluate datasets with the Microsoft Foundry SDK](https://learn.microsoft.com/azure/foundry/observability/how-to/cloud-evaluation-datasets)
- [Get cloud evaluation results](https://learn.microsoft.com/azure/foundry/observability/how-to/cloud-evaluation-results)
- [Evaluate your AI agents](https://learn.microsoft.com/azure/foundry/observability/how-to/evaluate-agent)
