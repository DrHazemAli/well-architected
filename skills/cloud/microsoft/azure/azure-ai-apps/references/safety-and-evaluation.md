# Guardrails, content safety and evaluation

## Guardrails (content filtering)

Microsoft Foundry applies guardrails, powered by Azure AI Content Safety, to model inputs and
outputs.

- **Microsoft Default guardrails** (for example `Default.V2`) apply when nothing else is assigned. They cannot be edited; create a custom guardrail to change behavior.
- **Custom guardrails** are assigned to a model deployment (the `raiPolicyName` property on the deployment) or to an agent. For agents, the agent's guardrail overrides the model's guardrail.
- **Per-request override:** a request can name a custom guardrail with the `x-policy-id` header; it overrides the deployment-level configuration for that call (not available for image input scenarios, which use the default guardrail).
- Unknown guardrail names in requests return an `InvalidContentFilterPolicy` error.

Harm categories and severities:

- Categories: hate, sexual, violence, self-harm.
- Severity levels: safe, low, medium, high. The default configuration filters medium and high severity for prompts and completions.
- Turning off or loosening the core harm filters requires approval from Microsoft (modified content filtering); turning Prompt Shields detection on or off does not.

Additional protections:

| Protection | What it does | Default and notes |
|---|---|---|
| Prompt Shields for user prompt attacks | Detects jailbreak attempts in user input | On by default in the default configuration |
| Prompt Shields for document (indirect) attacks | Detects instructions hidden in grounding data, tool output or retrieved documents | Off by default; enable it for RAG and agents that read untrusted content |
| Spotlighting (preview) | Helps the model distinguish trusted instructions from untrusted data | Preview, off by default |
| Protected material (text and code) | Detects known text content and public code; code annotations include source repository and license | Show citations for code when displaying it |
| Groundedness detection | Flags ungrounded statements relative to supplied sources | Streaming scenarios only; documents must be wrapped in the documented `<documents>` delimiter and JSON-escaped |

Application responsibilities:

- Handle filtered responses explicitly in the UX (explain, offer to rephrase) and log the annotation, not the blocked content.
- Do not send your system prompt to Prompt Shields; only user input and untrusted documents belong there.
- Treat every retrieved document, web page, email or tool output as untrusted. Combine document attack detection with least-privilege tools and confirmation steps for actions with side effects.
- Limit output length (`max_output_tokens`) and the tools an agent can call.
- Keep humans in the loop for consequential actions.

## Evaluation

Evaluate before release and continuously in production. Foundry provides evaluators in several
groups:

| Group | Evaluators (examples) | Use |
|---|---|---|
| General quality | Coherence, fluency | Any text generation |
| Textual similarity | Similarity, F1, BLEU, GLEU, ROUGE, METEOR | When you have ground-truth answers |
| RAG | Retrieval, document retrieval, groundedness, relevance, response completeness | RAG pipelines |
| Risk and safety | Hate and unfairness, sexual, violence, self-harm, protected material, indirect attack, code vulnerability, ungrounded attributes | Red teaming and release gates |
| Agents | Task adherence, intent resolution, tool call accuracy | Agentic applications |
| Custom | Your own code-based or AI-assisted evaluators | Domain-specific rules |

Some evaluators are deterministic; AI-assisted evaluators use a judge model and can explain their
scores. Several evaluators are in preview; check status before using them as hard gates.

### Evaluation plan template

1. **Dataset:** 100 or more representative questions, including edge cases, out-of-scope questions, adversarial prompts and questions that require refusing; expected answers or expected sources where possible.
2. **Metrics and thresholds:** for example groundedness and relevance above an agreed score, retrieval hit rate above an agreed rate, zero high-severity safety findings.
3. **Gates:** run the evaluation in CI for every change to prompts, model versions, guardrails, chunking or index schema; block release when thresholds fail.
4. **Production monitoring:** trace requests to Application Insights, sample production conversations for continuous evaluation, collect user feedback linked to traces.
5. **Model upgrades:** deploy the new version side by side, run the full evaluation, compare, then switch traffic.

Generative output is nondeterministic. Run each test case more than once for critical behaviors,
and compare distributions rather than single runs.

## Responsible AI practices to raise with the user

- Document intended uses, limitations and the human oversight in place.
- Tell users they are interacting with AI and that answers can be wrong; show citations.
- Plan for abuse monitoring, feedback and incident response.
- Review data handling: what is stored (conversations, files, agent threads), where, for how long, and who can read it.
