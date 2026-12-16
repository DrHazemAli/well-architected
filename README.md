![Well Architected: the complete engineering framework for enterprise and mission-critical AI agents](docs/assets/repo/well-architected.jpg)

<p align="center">
  <b>The full architectural set for AI-assisted software work.</b><br>
  Skills, references, deterministic checks, guardrails and a CLI
</p>

<p align="center">
  <a href="#why-this-repository-exists">Why</a> ·
  <a href="#add-the-skills-to-your-agent">Install</a> ·
  <a href="#what-is-inside">Contents</a> ·
  <a href="#skills-by-category">Skills</a> ·
  <a href="#start-here">Start here</a> ·
  <a href="#the-wa-cli">CLI</a> ·
  <a href="docs/cli/plan.md">Plan guide</a> ·
  <a href="#quality-checks">Checks</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="AUTHOR-NOTE.md">Author's note</a>
</p>

---

<h3 align="center">
  <img src="docs/assets/repo/wa-icon.png" alt="Well Architected product icon" width="94" height="94"><br>
  Well Architected
</h3>

<p align="center">
  <a href="CATALOG.md"><img src="https://img.shields.io/badge/skills-143-B87333?style=flat-square" alt="143 skills"></a>
  <a href="https://agentskills.io/specification"><img src="https://img.shields.io/badge/format-Agent_Skills-2F2F2F?style=flat-square" alt="Agent Skills format"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2F2F2F?style=flat-square" alt="MIT license"></a>
  <a href="packages/cli"><img src="https://img.shields.io/badge/CLI-Node_22%2B-2F2F2F?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="CLI on Node.js 22 or later"></a>
  <a href="https://mvp.microsoft.com/en-US/MVP/profile/4865c7ae-cb5b-4eb5-b128-608b1f9a6ebc"><img src="https://img.shields.io/badge/Microsoft-MVP-0078D4?style=flat-square&amp;logo=microsoft&amp;logoColor=white" alt="Microsoft MVP"></a>
</p>

<p align="center">
  <a href="docs/cli/README.md"><img src="https://img.shields.io/badge/CLI-Guide-B87333?style=flat-square" alt="Read the CLI guide"></a>
  <a href="docs/cli/create.md"><img src="https://img.shields.io/badge/Create-Guide-2F2F2F?style=flat-square" alt="Read the wa create guide"></a>
  <a href="docs/cli/gate.md"><img src="https://img.shields.io/badge/Gate-Guide-2F2F2F?style=flat-square" alt="Read the gate guide"></a>
  <a href="docs/cli/leaks.md"><img src="https://img.shields.io/badge/Leaks-Guide-2F2F2F?style=flat-square" alt="Read the internal leak scanning guide"></a>
  <a href="docs/cli/plan.md"><img src="https://img.shields.io/badge/Plan-Guide-B87333?style=flat-square" alt="Read the checked plan and plan guard guide"></a>
</p>

Well Architected is the full architectural set for AI-assisted software work: skills, long-form references, deterministic checks, operational guardrails and a CLI, built on the open [Agent Skills specification](https://agentskills.io/specification).

### Why this repository exists

AI coding agents are fast at producing code and weak at knowing which constraints matter. The expensive failures are architectural: a schema that cannot be migrated, a retry that doubles writes, a single-region design sold as highly available, an agent with more authority than its evidence. None of them fail a unit test.

Most skill libraries stop at advice. This one closes the loop. A task routes to the skill that owns it. The skill states the decision, the trade-offs, the failure modes and the checklist. The reference chapter explains the principle and the source behind the rule. Where the decision can be tested, a deterministic check proves it; where it cannot, a guardrail or a review question stands in. The same material serves the agent that writes the code and the architect who has to defend it.

The coverage is architectural, not a single layer: system and enterprise architecture, domain design and modular monoliths, APIs and messaging, SaaS and multitenancy, security and zero trust, reliability and observability, scale and data recovery, mission-critical operations, Microsoft Azure and Microsoft Foundry, and the engineering craft that keeps the architecture buildable. Microsoft/Azure is the working example; AWS and Google Cloud are named only where they differ.

The method is not generic best practice. It comes from [Hazem's Principles](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/README.md): object, contract, authority, scope, evidence, recovery. Every boundary has to answer those questions. The repository exists to make that method executable for an agent and reviewable for an engineer.

It is not a prompt pack and it does not wrap a model. The skills follow the open Agent Skills specification and run in Claude Code, OpenCode, Codex, GitHub Copilot, Cursor and Antigravity. The CLI adds routing, briefs, checks, handoff, project memory, guardrails, evaluation and audit without locking you to a vendor.

The motivation behind making this work publicly available is documented in the [author's note](AUTHOR-NOTE.md).

<details>
<summary><b>Quick start</b> — scaffold a project, route a task, run a check</summary>

Install `wa` with `npm install -g well-architected-cli`, then:

```bash
# Scaffold a project with docs, hooks and gate/leak configs
wa create my-app --yes

# Route a task to its owning skill
wa skills route "Design an OpenAPI REST contract"

# Run a deterministic check
wa check run resilience-patterns retry-budget -- chain.yaml

# Start a checked plan for a multi-step change
wa plan init orders-idempotency --objective "Make order creation idempotent"
wa plan brief orders-idempotency

# Gate the repository before you push
wa gate check --mode branch --base origin/main
```

</details>

> [!TIP]
> **1.0.2 highlights:** checked plans with `wa plan` and `checked-plan`, the opt-in `plan-guard`
> hook/plugin, and deterministic-checked skills for `bounded-uncertainty-clock`,
> `durable-append-log`, `rt-massive-durable-dataplane` and `server-side-rendering`. See the
> [plan guide](docs/cli/plan.md), [hook guide](docs/hooks/README.md) and [skill catalog](CATALOG.md).

## Well Architected CLI

One task, one owning skill, one deterministic check.

<p align="center">
  <a href="docs/cli/README.md">
    <img src="docs/assets/repo/wa-flow.svg" alt="Well Architected flow: task, skill router, owning skill, deterministic check, gate, fix and re-check, ship" width="100%">
  </a>
</p>

[![A wa terminal session: route a Postgres migration task to schema-migrations and run its migration-lint check](docs/assets/repo/wa-session.svg)](docs/cli/README.md)

> [!NOTE]
> **The industry problem:** AI accelerates code generation faster than architecture, consistency and review can keep up, producing duplicated logic, inconsistent patterns, security gaps and spaghetti that still passes tests.
> **Our fix:** route the task to the owning skill before the model writes code, then run its deterministic checks to catch what tests and review miss.

## Add the skills to your agent

Each button opens that agent's skill documentation. The skills themselves are plain folders, so
there is nothing to compile and no package to install.

<p align="center">
  <a href="https://code.claude.com/docs/en/skills"><img src="https://img.shields.io/badge/Claude_Code-Add_skills-B87333?style=for-the-badge&amp;logo=claude&amp;logoColor=white" alt="Add skills to Claude Code"></a>
  <a href="https://opencode.ai/docs/skills/"><img src="https://img.shields.io/badge/OpenCode-Add_skills-B87333?style=for-the-badge&amp;logo=opencode&amp;logoColor=white" alt="Add skills to OpenCode"></a>
  <a href="https://learn.chatgpt.com/docs/build-skills"><img src="https://img.shields.io/badge/Codex-Add_skills-B87333?style=for-the-badge" alt="Add skills to Codex"></a>
  <a href="https://docs.github.com/en/copilot/concepts/customizations/agent-skills"><img src="https://img.shields.io/badge/GitHub_Copilot-Add_skills-B87333?style=for-the-badge&amp;logo=githubcopilot&amp;logoColor=white" alt="Add skills to GitHub Copilot"></a>
  <a href="https://forum.cursor.com/t/cursor-folders-in-multi-root-workspaces/158433"><img src="https://img.shields.io/badge/Cursor-Add_skills-B87333?style=for-the-badge&amp;logo=cursor&amp;logoColor=white" alt="Add skills to Cursor"></a>
  <a href="https://antigravity.google/docs/skills/"><img src="https://img.shields.io/badge/Antigravity-Add_skills-B87333?style=for-the-badge&amp;logo=google&amp;logoColor=white" alt="Add skills to Antigravity"></a>
</p>

| Coding agent | Skill directory | Where the rules live |
|---|---|---|
| Claude Code | `.claude/skills/` | [Claude Code skills](https://code.claude.com/docs/en/skills) |
| OpenCode | `.agents/skills/` or `.opencode/skills/` | [OpenCode discovery](https://opencode.ai/docs/skills/#discovery) |
| Codex | `.agents/skills/` | [Codex local skills](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills) |
| GitHub Copilot | `.agents/skills/` or `.github/skills/` | [Copilot agent skills](https://docs.github.com/en/copilot/concepts/customizations/agent-skills) |
| Cursor | `.cursor/skills/` | [Cursor skill folders](https://forum.cursor.com/t/cursor-folders-in-multi-root-workspaces/158433) |
| Antigravity | `.agents/skills/` | [Antigravity skills](https://antigravity.google/docs/skills/) |

Copy whole folders, not just `SKILL.md`; references, scripts and assets are part of the skill.

```bash
WA=/absolute/path/to/well-architected
SKILLS=.agents/skills          # swap for .claude/skills, .cursor/skills or .github/skills

mkdir -p "$SKILLS"
cp -R "$WA/skills/tools-integrations/skill-router" "$SKILLS/"
cp -R "$WA/skills/software-design/api-design" "$SKILLS/"
cp -R "$WA/skills/software-engineering/ai-application-security" "$SKILLS/"
```

Install `skill-router` first if you are unsure what else to take. It maps a task to the skills
that fit it, and the tables below name a sensible starting set for each area.

Claude Code can install whole categories as plugins instead:

```text
/plugin marketplace add DrHazemAli/well-architected
/plugin install software-design@well-architected
/plugin install azure@well-architected
/plugin install guardrails@well-architected
/plugin install internal-leaks@well-architected
/plugin install plan-guard@well-architected
```

The `guardrails` plugin runs hooks on your machine. The `internal-leaks` plugin is opt-in and inert
without `.well-architected/internal-leaks.yaml`. The `plan-guard` plugin is opt-in, requires the
`wa` CLI and is inert without an active checked plan. Read [the hook guide](docs/hooks/README.md)
before you install any of them.

## What is inside

| Folder | What you will find | Size |
|---|---|---|
| [`skills/`](skills) | Guidance by category, each skill with a workflow, a decision table, anti-patterns, sharp edges and a checklist | 143 skills in 14 categories; 56 skills ship 63 checks, plus hook checks |
| [`hooks/`](hooks) | Shared guardrails: block likely secrets, block destructive shell commands, format edited files | 3 shared hooks, plus Azure, internal-leak and plan-drift hooks |
| [`tools/`](tools) | Deterministic scripts for SLO math, scorecards, evaluation gates and repository checks | 5 workload tools, plus repository scripts |
| [`packages/cli/`](packages/cli) | The installable `wa` CLI: create, plan, skill routing, handoff, memory, guard, check, gate, leaks and audit commands | TypeScript, Node 22+ |
| [`templates/`](templates) | Starting points for a project, skill, hook, smoke manifest or tool | 5 template folders |
| [`docs/cli/`](docs/cli/README.md) | Full CLI guides: `wa create`, `wa plan`, interactive prompt, gate, leaks, providers, exit codes and scripting | 5 guides |
| [`docs/hooks/`](docs/hooks/README.md) | Hook behaviour, false-positive handling, requirements and tests | 1 guide |
| [`docs/tools/`](docs/tools/README.md) | Deterministic tools, repository scripts and the check evidence contract | 2 guides |
| [`references/`](references/README.md) | The reasoning behind the skills: 14 folders, 57 chapters, the principle behind each decision and the sources | 57 chapters, 15 diagrams |

The references are the long form. Each chapter opens with the principle it applies, names the Microsoft/Azure example first, and ends with the skills that pair with it.

## Skills by category

The full list, with a one-line summary for every skill, is in the
[skill catalog](CATALOG.md) and the [JSON index](skills/index.json).

| Category | Covers | Start with |
|---|---|---|
| **Software Design** | Architecture, modules, dependency injection, APIs and their evolution, distributed systems, messaging, caching, partitioning, multi-tenancy, data modeling, UX | `architecture-patterns`, `dependency-injection`, `distributed-systems-fundamentals` |
| **Enterprise Architecture** | DDD, integration, identity, data platforms, governance, modernization | `strategic-ddd`, `legacy-modernization`, `data-platform-architecture` |
| **Software Engineering** | Requirements, reuse, resilience, performance and memory, concurrency, migrations, data access, observability, releases, supply chain, authorization, privacy, testing, security, CI/CD, docs, i18n | `requirements-clarification`, `resilience-patterns`, `performance-engineering` |
| **Cybersecurity** | OWASP Top 10:2025 and ASVS 5.0, injection, archive and decompression attacks, API authorization, agent red teaming | `owasp-top10-asvs`, `injection-defense`, `api-security` |
| **Data Recovery** | Backup and log-based recovery, point-in-time restore, WAL and binlog replay, missing-row backfill | `live-db-deleted-rows-recovery` |
| **Mission-Critical Systems** | Multi-region design, health models, data replication, chaos testing, releases | `mission-critical-architecture`, `multi-region-data`, `resilience-testing` |
| **Networking** | Internal address plans, subnet sizing, hub-and-spoke, peering, private DNS | `internal-network-design` |
| **Operations & Cost** | DORA delivery metrics, model release evidence, FinOps unit economics | `devops-delivery-metrics`, `mlops-lifecycle`, `finops-cost-engineering` |
| **Microsoft Azure** | Landing zones, hosting, data, identity, messaging, observability, WAF | `azure-well-architected`, `azure-landing-zones`, `azure-app-hosting` |
| **Microsoft Foundry** | Agents, models, evaluation, tracing, safety guardrails | `foundry-agents`, `foundry-evaluation`, `foundry-observability` |
| **Development Stacks** | Frontend, backend, mobile, desktop, databases, realtime, edge, AI/ML | `frontend`, `backend`, `realtime-systems` |
| **Programming Languages** | Idiomatic patterns for C++, C#, Go, Java and Kotlin, JavaScript and TypeScript, PHP, Python, Ruby, Rust, shell, SQL and Swift | `python`, `rust`, `sql` |
| **Domain Applications** | E-commerce, SaaS, content, communication, developer tools, games | `e-commerce`, `saas-platforms`, `communication-systems` |
| **Tools & Integrations** | Git, project management, dev environments, monitoring, repository analysis, agent tooling | `analyze-repo`, `skill-router`, `claude-code-plugin` |

The Azure and Foundry skills live under [`skills/cloud/microsoft/`](skills/cloud/microsoft).

## Start here

| If you are | Open |
|---|---|
| New to the repository | `skill-router`, then `requirements-clarification` |
| Want the reasoning behind a skill | [references/README.md](references/README.md), then the chapter it points to |
| Designing a service or API | `architecture-patterns`, `api-design`, `api-evolution` |
| Shipping to Azure | `azure-well-architected`, `azure-landing-zones`, `azure-app-hosting` |
| Running something that must not go down | `mission-critical-architecture`, `multi-region-data`, `resilience-testing` |
| Recovering lost production rows | `live-db-deleted-rows-recovery` |
| Adding AI or agents to a product | `ai-application-security`, `foundry-agents`, `foundry-evaluation` |
| Reviewing a design before it ships | `architecture-patterns`, `resilience-patterns`, `authorization-design` |
| Hardening an application or API | `owasp-top10-asvs`, `injection-defense`, `api-security` |
| Testing an agent's memory, retrieval or tools | `agentic-ai-red-teaming`, `ai-application-security` |
| Designing an internal network | `internal-network-design`, `azure-landing-zones` |
| Running delivery, models or cost | `devops-delivery-metrics`, `mlops-lifecycle`, `finops-cost-engineering` |
| Shrinking a page payload | `http-payload-optimization` |
| Planning a multi-step change or agent work | `checked-plan` |
| Designing high-scale durable realtime streams | `rt-massive-durable-dataplane`, `durable-append-log`, `bounded-uncertainty-clock` |
| Building or auditing SSR and hydration | `server-side-rendering`, `caching-strategies`, `http-payload-optimization` |

## The `wa` CLI

`wa` routes a task to the right skills, plans and guards multi-step changes with proof artifacts,
captures Git state for a handoff, keeps opt-in project memory, runs the checks that skills ship,
and checks agent events against a policy. It bundles the skill library, so it works from any
project directory. Build it from the checkout:

```bash
cd packages/cli
npm ci
npm pack
npm install -g ./well-architected-cli-1.0.2.tgz
wa --version
```

Run `wa` with no arguments in a terminal for the interactive prompt:

```text
$ wa
◆ well-architected wa 1.0.2
  143 skills · 63 checks · 14 categories
  /path/to/project

  Describe a task to find skills, or type / and press Tab for commands.
  /skills · /check · /help · Ctrl+C cancels · Ctrl+D exits

wa › retry storms between services
✓ Best match
  1  resilience-patterns  software-engineering  1 check
```

| At the `wa ›` prompt | What it does |
|---|---|
| plain text | Ranks skills for the task and numbers them |
| a number | Opens that row from the last list |
| `/skills [words]` | Picker over every skill, filtered by the words |
| `/categories` | Picker over categories, then over the skills in the chosen one |
| `/show <skill>` | Description, tags, file and the checks the skill ships |
| `/check [skill] [check] [args]` | Runs a check, asking for whatever you left out |
| `/help`, `/clear` | Show the command list, clear the screen |
| `/exit`, `/quit`, `exit`, `quit`, `Ctrl+D` | Leave the prompt |
| `Ctrl+C` | Cancel the running command without leaving the prompt |

`wa exit` also returns `0`, so scripts that share the prompt vocabulary can call it directly.

Direct commands for scripts and coding agents:

```bash
# scaffold project structure, architecture, hooks and policies
wa create my-app --yes --json

# bind a multi-step change to architecture, lifecycle, constraints and proofs
wa plan init orders-idempotency --objective "Make order creation idempotent"
wa plan verify orders-idempotency
wa plan check orders-idempotency
```

```bash
wa skills route "Design an OpenAPI REST contract" --json
wa skills show resilience-patterns        # description, file and the checks it ships
wa skills brief resilience-patterns       # the decision sections, about 1,200 tokens
wa skills categories
wa check list                             # every deterministic check skills ship
wa check plan "retry storms between services"   # the checks to run, already routed
wa check run resilience-patterns retry-budget -- chain.yaml
wa handoff --note "Finish the migration and verify rollback" -o HANDOFF.md
wa memory init
wa memory search "auth rollback" --json
wa mcp --repo "$PWD"                      # read-only MCP server over project memory
```

`wa skills brief` is the cheap read: a full skill averages about 3,600 tokens and the largest is
close to 9,000, while a brief keeps the sections that change a decision and drops examples and
reference detail. At the default budget it is about a third of the file, and around a tenth to a
fifth of the longest skills. Raise `--budget` when the task needs the workflow, or open
`local_path` when it needs everything.

Without provider credentials, `handoff` still writes an offline report from Git. Set
`OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or an Azure OpenAI endpoint to add a model-written summary.
The [CLI guide](docs/cli/README.md) covers `wa create`, `wa plan`, gate, leaks, evaluation, review, audit, backends and exit codes.

## Guardrail hooks

Three hooks run before or after Claude Code tool calls: a secret scan on writes, a blocker for
commands that are hard to undo, and a formatter for the file you just edited. The `azure` plugin
adds a fourth that blocks commands deleting Azure resources.

The optional `internal-leaks` plugin adds the internal-leak edit hook and is inert without a
project manifest. The optional `plan-guard` plugin injects the active checked plan, blocks
out-of-plan edits, preserves the plan through compaction and checks drift per batch/turn/task; it
requires the `wa` CLI and is inert without an active plan. See [docs/cli/plan.md](docs/cli/plan.md).

Hooks execute on your machine with your permissions. Read [docs/hooks/README.md](docs/hooks/README.md)
before installing them, as you would read any code you are about to run.

## Deterministic tools

| Tool | Use it to |
|---|---|
| [`tools/slo_calculator.py`](tools/slo_calculator.py) | Turn an SLO into downtime budgets, burn rates and alert thresholds |
| [`skills/mission-critical/mission-critical-architecture/scripts/composite_slo.py`](skills/mission-critical/mission-critical-architecture/scripts/composite_slo.py) | Compute composite availability across dependencies, regions and stamps |
| [`skills/cloud/microsoft/azure/tools/waf_scorecard.py`](skills/cloud/microsoft/azure/tools/waf_scorecard.py) | Score a workload per Well-Architected pillar and fail a build below a minimum |
| [`skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py`](skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py) | Fail a release when AI evaluation metrics miss their thresholds |
| [`skills/enterprise-architecture/tools/adr_new.py`](skills/enterprise-architecture/tools/adr_new.py) | Create the next numbered Architecture Decision Record |

Skills keep their checks in `scripts/` and declare them in `checks.json`. Every check is deterministic and follows one contract; the [catalog](CATALOG.md) lists all 63 skill checks.

[![A wa check run showing a passing migration-lint result and its JSON contract](docs/assets/repo/wa-check.svg)](docs/cli/README.md)

## Quality checks

CI runs these repository gates on every pull request:

```bash
npm ci
python3 skills/tools-integrations/husky/scripts/husky_check.py .
python3 tools/repo/validate_skills.py
python3 tools/repo/build_catalog.py --check
python3 tools/repo/run_checks.py
python3 tools/repo/skill_overlap.py
python3 -m unittest discover -s tests
```

It then builds the CLI and checks every distribution surface:

```bash
npm --prefix packages/cli ci
npm --prefix packages/cli run build
node --test packages/cli/tests/*.test.mjs
# smoke: --version, skills brief, check plan, check list, check run
python3 tools/repo/audit_coverage.py
node packages/cli/scripts/route-coverage.mjs
npx -y @anthropic-ai/claude-code plugin validate --strict .claude-plugin/marketplace.json
```

The references have their own check: `python3 references/verify.py` for structure, front matter and internal links, or add `--online` to re-check every source URL.

The gate runs the checks a repository configures on every commit, against a branch, or over a scope: `wa gate check`. See [docs/cli/gate.md](docs/cli/gate.md) for the config and [docs/tools/checks.md](docs/tools/checks.md) for the check rules.

Internal leak scanning finds project-scoped internal paths, keys and values in build outputs, responses and logs: `wa leaks scan`. See [docs/cli/leaks.md](docs/cli/leaks.md) for the manifest, runtime capture and optional hook.

Checked plans turn a multi-step task into a verified change contract with captured proof artifacts and an optional drift guard: `wa plan`. See [docs/cli/plan.md](docs/cli/plan.md) for the contract, proof model, hook events and guard configuration.

**Maintenance**

- **Never hand-edit generated files.** Run `python3 tools/repo/build_catalog.py`; it writes `CATALOG.md`, `skills/index.json` and `.claude-plugin/marketplace.json`.
- **Check sources weekly.** `python3 tools/repo/verify_sources.py` fetches every `## Sources` link and reports dead, moved, blocked and unreachable pages. Add `--fail` to make dead links a gate.
- **Install PyYAML.** `validate_skills.py` and the repository YAML tools need it.

## Requirements

- **Node.js 22 or later** for the `wa` CLI and the root Husky hook. Run `npm install` once at the
  repository root to install the commit-msg hook.
- **Python 3.9 or later** for skill checks and repository scripts. Several checks and the
  validator read YAML, so install PyYAML. One check, `reuse-scan`, reads `pyproject.toml` with
  `tomllib`, which needs Python 3.11 or later.
- **Git** for handoffs and project memory, which is scoped to a checkout.

## Ask the question you are afraid to ask

> [!TIP]
> "Knowledge unlocks the next move. I have seen capable engineers freeze, not because they lacked intelligence, but because they lacked the word. Not knowing the name of a failure does not mean it cannot be mitigated. Somewhere, in another field, someone has already paid for that lesson. I built this repository so that knowledge reaches you before the incident does."
>
> Hazem Ali

| Question | Common answer | Hazem's answer |
|---|---|---|
| "I dropped the production database. The last backup covers 9M of the 10M users." | Restore the backup and ask the missing million to sign up again. | Do not restore over production. Stop the writer, freeze WAL or binlog retention, clone the backup, roll forward to before the drop, then merge only the missing rows in throttled, idempotent batches. Read [`live-db-deleted-rows-recovery`](skills/data-recovery/live-db-deleted-rows-recovery/SKILL.md) and [incident response](references/13-reliability-and-observability/04-incident-response-and-learning.md). |
| "We have nightly backups, so we are covered." | Yes, the backup runs every night. | A backup you have never restored is a hope. Replication is not backup: a delete or corruption replicates instantly. Test the restore and measure the RTO and RPO you achieve. Read [`multi-region-data`](skills/mission-critical/multi-region-data/SKILL.md) and [resilience and failure containment](references/13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md). |
| "Kafka gives us exactly-once, so duplicates are handled." | The broker guarantees exactly-once delivery. | Exactly once is scoped to the broker's read-process-write path. Once the side effect is another database or an HTTP call, you have at-least-once plus idempotency. Ask: exactly once for what, across which boundary? Read [`reliable-messaging`](skills/software-design/reliable-messaging/SKILL.md) and [messaging models](references/09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md). |
| "We deployed to two regions, so we are active-active." | Two regions means active-active. | Two regions is a deployment, not a data strategy. Reads scale with replicas; writes need a single writer or a conflict strategy. Classify each entity, name RPO and RTO, and test failover. Read [`multi-region-data`](skills/mission-critical/multi-region-data/SKILL.md) and [resilience and failure containment](references/13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md). |
| "Our SLO is 99.99%, so the system is reliable." | The SLO says 99.99%, so we are good. | An SLO is a target, not evidence. If the SLI is not measured on a user-visible outcome, the number is a wish. Define the SLI, measure it, and spend the error budget. Read [`reliability-engineering`](skills/software-engineering/reliability-engineering/SKILL.md) and [SLOs and error budgets](references/13-reliability-and-observability/01-slos-error-budgets-and-alerting.md). |
| "We use microservices because they scale." | Microservices scale better. | You are buying network calls, partial failure and versioning before you know the boundaries. Start with a modular monolith, enforce the boundaries, and extract when the boundary and team justify it. Read [`modular-monolith-blueprint`](skills/software-design/modular-monolith-blueprint/SKILL.md) and [why modular monolith first](references/06-modular-monolith-blueprint/01-why-modular-monolith-first.md). |
| "Put it on a queue. The queue will absorb the burst." | The queue buffers traffic, so the backend is protected. | A queue buys time, not capacity. With a fixed drain rate, the backlog is a future outage. Bound the queue, measure the age of the oldest message, and shed at admission. Read [`concurrency`](skills/software-engineering/concurrency/SKILL.md) and [queues and backpressure](references/14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md). |
| "One slow dependency and every service is retrying." | Increase the retry count and restart the services. | The retries are the outage. Retry at one layer, cap attempts, add jitter and a deadline, and put a breaker in front of the failing dependency. Read [`resilience-patterns`](skills/software-engineering/resilience-patterns/SKILL.md) and [resilience and failure containment](references/13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md). |
| "Customers were charged twice and the ledger no longer matches the provider." | Run a script to correct the balances. | Do not patch the number. State the invariant, compare the ledger to the provider settlement, define key and tolerance, queue unmatched entries, and repair with an audit trail. Read [`consistency-models`](skills/software-design/consistency-models/SKILL.md) and [reconciliation design](references/10-count-reconciliation/03-reconciliation-design-and-drift-detection.md). |
| "A tenant can see another tenant's records." | Add the missing WHERE clause and ship a hotfix. | That fixes one query. Derive the tenant from the verified token, enforce it in the application and the data layer, and carry it through cache keys, queues and jobs. Read [`multi-tenancy-architecture`](skills/software-design/multi-tenancy-architecture/SKILL.md) and [tenant identity and context](references/11-saas-architecture/02-identity-routing-and-tenant-context.md). |
| "We run three availability zones. Isn't that highly available?" | Three zones is the resilience story. | Zones survive a zone failure, not a regional one. Set tolerable downtime and RTO/RPO, then decide whether multi-region is justified. If it is, use independent stamps, a small global entry point and a data layer designed for regional loss. Read [`mission-critical-architecture`](skills/mission-critical/mission-critical-architecture/SKILL.md) and [resilience and failure containment](references/13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md). |
| "Our agent has production write access. The prompt tells it to be careful." | The prompt is strict enough. | A prompt is not a control. The model proposes and an independent control plane authorizes. Use the fewest tools, narrowest permissions and human approval for high-impact actions, then audit the decisions. Read [`ai-application-security`](skills/software-engineering/ai-application-security/SKILL.md) and [threat modeling and secure design](references/12-security-and-zero-trust/01-threat-modeling-and-secure-design.md). |

## Contributing

Contributions are welcome when they are correct, current and something a senior engineer would
actually do.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md).
2. Scaffold a new skill with `python3 tools/repo/new_skill.py <category> <skill-name>`.
3. Cite the pages you relied on in `## Sources`.
4. Run the checks above and regenerate the catalog before you open a pull request.

New skills follow the Agent Skills specification strictly. Azure, Foundry, mission-critical and
enterprise skills cite the vendor and standards pages they follow in `## Sources`.

Commits follow Conventional Commits. Run `npm install` once at the repository root to install the
Husky `commit-msg` hook; the full rule and types are in [`CONTRIBUTING.md`](CONTRIBUTING.md).

Every skill is inventoried in [`tools/repo/originals.txt`](tools/repo/originals.txt). Some skills
adapt guidance published elsewhere; the translation-only subset is in
[`tools/repo/translation-only.txt`](tools/repo/translation-only.txt). Keep those faithful to
their source: wording and translation fixes are welcome, rewrites and new sections are not. To
take the topic further, add a new skill and cross-link both under `Related skills`.

## Share this repository

If a skill saves you a review cycle or changes a decision, pass it on.

<p align="center">
  <a href="https://github.com/DrHazemAli/well-architected"><img src="https://img.shields.io/badge/Star-this_repo-B87333?style=for-the-badge&amp;logo=github&amp;logoColor=white" alt="Star this repository"></a>
  <a href="https://github.com/DrHazemAli/well-architected/fork"><img src="https://img.shields.io/badge/Fork-it-2F2F2F?style=for-the-badge&amp;logo=github&amp;logoColor=white" alt="Fork this repository"></a>
  <a href="https://twitter.com/intent/tweet?text=Well%20Architected%3A%20engineering%20judgment%20your%20coding%20agent%20can%20load%20and%20follow.&amp;url=https%3A%2F%2Fgithub.com%2FDrHazemAli%2Fwell-architected"><img src="https://img.shields.io/badge/Share-on_X-000000?style=for-the-badge&amp;logo=x&amp;logoColor=white" alt="Share on X"></a>
  <a href="https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2FDrHazemAli%2Fwell-architected"><img src="https://img.shields.io/badge/Share-on_LinkedIn-0A66C2?style=for-the-badge&amp;logo=linkedin&amp;logoColor=white" alt="Share on LinkedIn"></a>
</p>

## License

[MIT](LICENSE). Original skills remain under their original license and authorship.

---

<p align="center">
  <sub>Built and maintained by <a href="https://github.com/DrHazemAli">Hazem Ali</a>,
  <a href="https://mvp.microsoft.com/en-US/MVP/profile/4865c7ae-cb5b-4eb5-b128-608b1f9a6ebc">Microsoft MVP</a>.
  If a skill saves you a review cycle, star the repository or contribute one back.</sub>
</p>
