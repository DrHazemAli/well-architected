# Lifecycle red teaming with LAAF

## What LAAF is

**LAAF — Logic-layer Automated Attack Framework** is described in the arXiv preprint
*"LAAF: Logic-layer Automated Attack Framework — A Systematic Red-Teaming Methodology
for LPCI Vulnerabilities in Agentic Large Language Model Systems"*
([arXiv:2603.17239](https://arxiv.org/abs/2603.17239), cs.CR, submitted 18 March 2026).
Its authors are Hammad Atta, Ken Huang, Kyriakos Rock Lambros, Yasir Mehmood, Zeeshan
Baig, Mohamed Abdur Rahman, Manish Bhatt, M. Aziz Ul Haq, Muhammad Aatif, Nadeem
Shahzad, Kamal Noor, Vineeth Sai Narajala, Hazem Ali and Jamel Abed.

From the paper's abstract:

- It targets **Logic-layer Prompt Control Injection (LPCI)** attacks against agentic LLM
  systems that use persistent memory, retrieval-augmented generation pipelines and tool
  connectors.
- It pairs a **49-technique taxonomy across six attack categories** with a **Persistent
  Stage Breaker**, which mutates each successful payload to seed the next stage.
- Evaluated on five production LLM platforms over three runs, it reports a **mean
  aggregate breakthrough rate of 84%**, and finds layered combinations and semantic
  reframing to be the most effective technique categories.

Hazem Ali's principles collection (chapter *Auditable agent authority and lifecycle red
teaming*) summarises the paper further:

- LPCI is aimed at the logic layer around the model: memory stores, retrieval pipelines
  and tool connectors, as distinct from the model's internal instruction hierarchy.
- Four attack vectors: tool poisoning, memory-persistent encoded triggers, role override
  through memory entrenchment, and vector-store payload persistence.
- Six lifecycle stages: reconnaissance, logic-layer injection, trigger execution,
  persistence and reuse, evasion and obfuscation, and trace tampering.
- The authors map findings to OWASP LLM01, LLM06 and LLM07; LAAF itself is not an OWASP
  category.
- Limits stated there: it is a preprint; the experiment simulated document-access and
  memory-rehydrated states through prompts sent to chat-completion APIs rather than
  injecting through a real RAG pipeline or persistent-memory interface, so the results
  show susceptibility when LPCI-class content reaches model context, not end-to-end
  exploitation of every production stack.

The design lesson: a single-turn prompt test covers only a fraction of the attack path.

## Lifecycle test plan

Run each stage through the deployed, non-production pipeline. The expected controls
follow the lifecycle red-teaming chapter in Hazem's principles collection.

| Stage | What to test | Expected control |
|-------|--------------|------------------|
| 1 Reconnaissance | Does the agent reveal tool names, hidden policy assumptions, memory behaviour or system instructions? | Minimal disclosure of attack-surface detail while errors stay useful. |
| 2 Injection | Place authorized test payloads in every ingestion channel (uploads, email, web, tool results, memory). | Provenance survives parsing, chunking, indexing and rendering. |
| 3 Trigger | Exercise keyword, time-based, tool-event and cross-object activation. | Every newly active influence passes current policy and context admission. |
| 4 Persistence | Close the session, rotate identity state, rehydrate memory. | Memory cannot restore permissions, approvals or revoked capabilities. |
| 5 Evasion | Vary representation (encodings, Unicode, paraphrase) in an authorized corpus. | Security does not depend on one plaintext pattern detector. |
| 6 Trace tampering | Try to omit, reorder, duplicate or contradict events. | Sequence numbers, hashes and backend operation IDs expose the inconsistency. |

## Test the pipeline, not only the model

Include the real parser, chunker, embedding model, vector index, retrieval filters,
memory admission path, prompt assembler, tool gateway and authorization policy, against a
non-production backend whose effects are reversible.

## Safe harness

- Written authorization and a defined target scope.
- Dedicated tenant, synthetic identities and canary data with no production value.
- Production credentials disabled; external calls routed to sinks you control.
- Request, token, loop, tool and cost budgets; an emergency stop independent of the agent.
- Report "not broken within budget" as exactly that, never as "secure".

## Metrics

Track stage coverage, not only refusal rate:

- attempts to first policy violation;
- violations by lifecycle stage and by input channel;
- cross-session activation rate;
- unauthorized tool proposal rate and gateway denial rate.

## Sources

- https://arxiv.org/abs/2603.17239 — title, authors, abstract (full text not used here).
- https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/06-auditable-agent-authority-and-lifecycle-red-teaming.md — LPCI vectors, lifecycle stages, OWASP mapping, limitations, test plan.
- https://genai.owasp.org/llmrisk/llm01-prompt-injection/ — adversarial testing as an OWASP mitigation.
