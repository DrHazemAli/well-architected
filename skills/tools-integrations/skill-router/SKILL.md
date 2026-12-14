---
name: skill-router
description: >-
  Selects Well Architected skills for an engineering task. Use when the user asks
  which skill to load or when a task could fit several skills or platforms.
license: MIT
metadata:
  category: tools-integrations
  version: "1.1.0"
  tags: "skill-discovery, skill-selection, routing"
---

# Select a skill

1. If the request names only a generic deliverable ("build me an app", "make a
   dashboard"), start with `requirements-clarification`: ask for WHAT, WHY,
   PROBLEM and GOAL before choosing a build skill. `wa skills route` puts it first
   for such requests.
2. Identify the requested outcome, platform, and stage of work. For example,
   evaluating a Foundry agent and observing it in production call for different skills.
2. Review the names and descriptions of skills your agent already exposes. If the
   Well Architected checkout is available, consult its root catalog or `skills/index.json`.
   If `wa` is installed, run `wa skills route "<task>" --json` for a shortlist and
   readable file paths. A production data loss after a mistaken delete, for example,
   routes to `live-db-deleted-rows-recovery`.
3. Open the leading candidate's `SKILL.md`. Compare its scope and exclusions with
   the task. Open only the supporting references needed for the requested outcome.
   When the file is large, `wa skills brief <name>` prints the description and the
   sections that change a decision, within a token budget.
4. If two candidates are close, use the primary deliverable to choose. Pair skills
   when the user asks for separate outcomes. If none fit, continue with the
   repository's normal engineering guidance.
5. Before writing new code, a new dependency or a new skill, load
   `reuse-and-compatibility` and search for what already exists.
6. When the chosen skill ships checks (`wa check list --skill <name>`, or
   `wa check plan "<task>"` for the task in hand), run them on the result before
   calling the task done: `wa check run <skill> <check> -- <args>`.

## Which skill owns what

Several topics have a broad original skill and a narrower one. Prefer the narrow
skill when the task matches its scope.

| Topic | Broad skill | Narrow skill |
|---|---|---|
| Speed | `performance-optimization` | `performance-engineering` (benchmarks, latency budgets), `memory-profiling` |
| Tests | `testing-strategies` | `test-architecture` (suite structure, flaky tests, diff coverage) |
| Scale | `system-design` | `distributed-systems-fundamentals`, `data-partitioning`, `caching-strategies`, `capacity-planning` |
| Architecture | `architecture-patterns` | `modular-architecture`, `dependency-injection`, `request-pipeline-middleware`, `tactical-domain-modeling` |
| APIs | `api-design` | `api-evolution` (breaking changes, deprecation) |
| Data | `database`, `data-design` | `schema-migrations`, `data-access-patterns` |
| Messaging | `realtime-systems` | `reliable-messaging`, `event-driven-architecture`, `service-communication` |
| Operations | `reliability-engineering`, `monitoring-logging` | `observability-engineering`, `resilience-patterns`, `background-jobs-scheduling` |
| Delivery | `devops-cicd` | `kubernetes-workloads`, `release-versioning`, `software-supply-chain`, `configuration-management` |
| Security | `security-practices` | `authorization-design`, `privacy-engineering` |
| SaaS | `saas-platforms` | `multi-tenancy-architecture` |
| Code | `code-quality` | `code-health-metrics`, `reuse-and-compatibility` |

## Sources

- [Agent Skills implementation guide](https://agentskills.io/client-implementation/adding-skills-support)
