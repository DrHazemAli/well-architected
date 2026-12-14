# Guardrail controls and tuning

From "Guardrails and controls overview", "How to configure guardrails and controls", "Prompt Shields"
and "Harm categories and severity levels" on Microsoft Learn.

## Risk matrix

| Risk | Models | Agents | Status |
|---|---|---|---|
| Hate, Sexual, Self-harm, Violence | Yes | Yes | GA |
| User prompt attacks (jailbreak) | Yes | Yes | GA |
| Indirect attacks | Yes | Yes | GA |
| Protected material for code | Yes | Yes | GA |
| Protected material for text | Yes | Yes | GA |
| Spotlighting | Yes | No | Preview |
| Groundedness | Yes | No | Preview (retires April 30, 2027) |
| Personally identifiable information | Yes | Yes | Preview |
| Task adherence | Yes | Yes | Preview |

Agent guardrails for content safety in Foundry Agent Service are preview overall.

| Intervention point | Applies to |
|---|---|
| User input | Models and agents |
| Tool call (preview) | Agents |
| Tool response (preview) | Agents |
| Output | Models and agents |

| Action | Applies to |
|---|---|
| Annotate | Models only |
| Annotate and block | Models and agents |

## Severity and blocking levels

| Blocking level | Blocks | Note |
|---|---|---|
| Off | Nothing | Output filtering off needs approval for modified guardrails |
| Low | High only | Least restrictive |
| Medium | Medium and high | |
| High | Low, medium and high | Most restrictive |

"Safe" content is annotated, never filtered. Changing a blocking level does not change classification.
Content Safety text severities use 0–7 (or trimmed 0/2/4/6); images return 0/2/4/6.

## Inheritance

- Custom guardrail assigned to an agent: used, and it fully overrides the model's guardrail.
- No agent guardrail: the agent inherits its model deployment's guardrail.
- Request-time `x-policy-id` header: overrides the deployment's guardrail for that call (not for image input).
- Violence, Hate, Sexual and Self-harm controls on user input and output can be overridden but not deleted.

## Prompt Shields inputs

- `userPrompt`: untrusted user message. `documents`: third-party content (files, emails, web pages,
  tool results). Do not send the system prompt to either.
- User prompt attack detection is on by default; document attack detection is off by default.
- Annotations report `detected` and `filtered` per control, for example
  `prompt_filter_results[].content_filter_results.jailbreak`.
- Spotlighting base-64 encodes documents to mark lower trust; Chat Completions only; more tokens.

## Tuning playbook for false positives

1. Reproduce with the exact request on a non-production deployment with the same guardrail.
2. Read annotations: which risk, severity and intervention point triggered.
3. Check message roles: system prompt in `system`, not in user content or documents.
4. Switch only the offending control to annotate (models) or a less strict level for that category and
   point; keep other controls unchanged.
5. Measure on a representative set (benign and adversarial), including non-English traffic.
6. For document attacks from trusted internal sources, exempt those sources rather than disabling detection.
7. Re-run safety evaluators and red teaming; record the change and the evidence in the guardrail's history.
8. Watch production annotations for a week; revert if harmful content rates rise.

## Latency

Expect roughly 50–100 ms extra per intervention point; agents with tool call and tool response
scanning add more per tool round trip.

## Sources

- [Guardrails and controls overview](https://learn.microsoft.com/azure/foundry/guardrails/guardrails-overview)
- [How to configure guardrails and controls](https://learn.microsoft.com/azure/foundry/guardrails/how-to-create-guardrails)
- [Prompt Shields in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/openai/concepts/content-filter-prompt-shields)
- [Harm categories and severity levels](https://learn.microsoft.com/azure/foundry/openai/concepts/content-filter-severity-levels)
