# OWASP LLM 2025 and Agentic 2026 risks mapped to design controls

Two OWASP GenAI Security Project lists apply to AI applications:

- **OWASP Top 10 for LLM Applications 2025** (LLM01–LLM10), for any application that
  calls a language model.
- **OWASP Top 10 for Agentic Applications 2026** (ASI01–ASI10), announced on
  9 December 2025, for systems where models plan and take actions.

Use both for agents: the LLM list covers the model boundary, the agentic list covers
autonomy, delegation and multi-agent behaviour. The "OWASP says" column summarises the
OWASP page where it was read; the "Design controls" column is this skill's guidance.

## OWASP Top 10 for LLM Applications 2025

| ID | Risk | OWASP says (summary) | Design controls |
|----|------|----------------------|-----------------|
| LLM01 | Prompt Injection | Direct (user input) and indirect (external content) injection. Mitigations: constrain behaviour, define and validate output formats, filter input and output, least privilege, human approval for high-risk actions, segregate external content, adversarial testing. | Gateway between model and tools; untrusted content passed as marked data; attack detection on prompts and documents; red teaming across the lifecycle. |
| LLM02 | Sensitive Information Disclosure | (Listed; page not read for this skill.) | Permission-aware retrieval; no secrets in prompts or context; output filtering for sensitive data; retention limits on conversation logs. |
| LLM03 | Supply Chain | (Listed; page not read for this skill.) | Pin model, adapter and package versions; take models and tools from trusted registries; verify provenance; inventory MCP servers and plugins. |
| LLM04 | Data and Model Poisoning | (Listed; page not read for this skill.) | Validate and track training, fine-tuning and RAG sources; quarantine new content; evaluate before promotion. |
| LLM05 | Improper Output Handling | Treat output as untrusted; validate before backend use; encode for the destination; parameterized queries; strict CSP; log and monitor outputs. | Structured output with schema validation; encode per destination; never `eval` or shell-execute output. |
| LLM06 | Excessive Agency | Root causes: excessive functionality, permissions, autonomy. Mitigations: minimize extensions and their functions, avoid open-ended extensions, minimize permissions, run in the user's context, require approval, complete mediation, sanitize inputs and outputs. Logging and rate limiting limit damage. | Narrow tools, user-scoped identity, consequence levels with approval for consequential actions, downstream authorization. |
| LLM07 | System Prompt Leakage | The system prompt is not a secret or a security control. Keep credentials and permission rules out of prompts, add external guardrails, enforce authorization outside the model. | Assume the prompt leaks; authorization in code; separate agents for different privilege levels. |
| LLM08 | Vector and Embedding Weaknesses | Permission-aware vector stores and data partitioning; validate and authenticate sources; classify combined data; tamper-resistant retrieval logs. | Tenant isolation in indexes; security filters before promotion; provenance per chunk. |
| LLM09 | Misinformation | (Listed; page not read for this skill.) | Grounding with citations; evaluation for groundedness; UX that shows sources and uncertainty; human review where decisions matter. |
| LLM10 | Unbounded Consumption | Input size limits, rate limiting, resource allocation management, timeouts and throttling, sandboxing, monitoring and anomaly detection, graceful degradation, limits on queued actions, among others. | Per-user and per-task token, tool-call, loop and cost budgets; timeouts; graceful degradation. |

## OWASP Top 10 for Agentic Applications 2026

| ID | Risk (OWASP summary) | Design controls |
|----|----------------------|-----------------|
| ASI01 | Agent Goal Hijack — attackers redirect an agent's objectives. | Fixed task scope from the user's request; goal and plan changes treated as consequential; untrusted content cannot set goals. |
| ASI02 | Tool Misuse and Exploitation — legitimate tools misused through injection or misalignment. | Allow-listed narrow tools; argument validation; per-tool budgets; approval for consequential tools. |
| ASI03 | Identity and Privilege Abuse — dynamic trust and delegation between agents and systems exploited. | Act in the user's context; short-lived, audience-bound tokens; no token passthrough; no privilege inherited from another agent. |
| ASI04 | Agentic Supply Chain Vulnerabilities — agents, tools and components introduce supply-chain risk. | Inventory and pin tools, MCP servers, prompts and models; verify provenance; review tool descriptions as untrusted input. |
| ASI05 | Unexpected Code Execution (RCE) — agentic systems, including vibe-coding tools, run unintended code. | Sandboxed execution with no credentials and restricted network; human approval before running generated code outside the sandbox. |
| ASI06 | Memory and Context Poisoning — stored or retrievable information is corrupted. | Memory admission with provenance; quarantine; memory cannot grant permissions; re-check policy on retrieval. |
| ASI07 | Insecure Inter-Agent Communication — communication between agents is insecure. | Authenticate agents; sign or integrity-protect messages; validate messages from other agents as untrusted input. |
| ASI08 | Cascading Failures — one fault spreads across an agentic system. | Isolation between agents; budgets and circuit breakers; validation at every hop; kill switch. |
| ASI09 | Human-Agent Trust Exploitation — attackers abuse the trust users place in agents. | Show sources and exact actions; never let the agent ask for credentials; clear approval screens with target and impact. |
| ASI10 | Rogue Agents — malicious or compromised agents deviate from intended behaviour. | Behaviour monitoring against declared scope; audit trail that survives a compromised agent; revocation and kill switch. |

## How LAAF relates

LAAF (arXiv:2603.17239) is a research methodology, not an OWASP project or list entry.
According to the summary in Hazem Ali's principles collection, its authors map their
findings to LLM01, LLM06 and LLM07. See
[laaf-lifecycle-red-teaming.md](laaf-lifecycle-red-teaming.md).

## Sources

- https://genai.owasp.org/llm-top-10/
- https://genai.owasp.org/llmrisk/llm01-prompt-injection/
- https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/
- https://genai.owasp.org/llmrisk/llm062025-excessive-agency/
- https://genai.owasp.org/llmrisk/llm072025-system-prompt-leakage/
- https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/
- https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/
- https://genai.owasp.org/top-10-for-agentic-applications-2026/
- https://genai.owasp.org/2025/12/09/owasp-top-10-for-agentic-applications-the-benchmark-for-agentic-security-in-the-age-of-autonomous-ai/
