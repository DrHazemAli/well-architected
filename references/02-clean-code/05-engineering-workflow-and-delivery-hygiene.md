---
title: Engineering Workflow and Delivery Hygiene
folder: 02-clean-code
order: 5
sources_verified: 2026-12-14
---

# Engineering Workflow and Delivery Hygiene

Code quality survives only if the path from commit to production is short, reviewed, automated and measured; otherwise good intentions lose to release pressure.

> **The principle I use here.** Change is a controlled experiment. Every release needs a rollback, an owner and evidence that it can be reversed. See [Governed change, canaries and rollback](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/04-governed-change-canaries-and-rollback.md).

## Review as a quality gate that people can live with

Google's engineering practices spell out what a review is for: the reviewer approves when the change improves overall code health, not when it is perfect, and reviews should be small and fast because a stalled review blocks the author and invites batch changes. Read it as a contract with three clauses: small changes, prompt response, and comments about the code rather than the person.

A review checklist that fits in a comment:

- Does the change do one thing, and is that thing described?
- Are failure paths handled, not just the happy path?
- Is new behaviour tested, and would the test fail if the behaviour broke?
- Are logs, metrics and errors actionable without a debugger?
- Does it respect the module boundaries in [../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md](../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md)?
- Is any secret, tenant identifier or personal data leaking into logs?

## Branching and integration

[Trunk-based development](https://trunkbaseddevelopment.com/) is the documented practice behind most high-performing delivery: short-lived branches, frequent integration, and release from trunk behind toggles. The alternative, long-lived feature branches, delays integration and concentrates risk into a merge.

The [Twelve-Factor App](https://12factor.net/) supplies the application-level contract that makes trunk-based delivery safe: configuration in the environment, stateless processes, disposability, logs as event streams, and dev/prod parity. These are the properties that let an instance be replaced at any time, which is also what makes [../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md](../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md) achievable.

## The four metrics that show whether delivery works

DORA's delivery metrics are the accepted shorthand, and both the names and the grouping have moved. The [dora.dev guide](https://dora.dev/guides/dora-metrics-four-keys/) now uses five metrics in two groups. Throughput has three: change lead time (commit to production), deployment frequency, and failed deployment recovery time. Instability has two: change fail rate (the share of deployments needing immediate intervention) and deployment rework rate (the share of deployments that are unplanned and caused by a production incident). The guide says this five-metric model replaced the original four keys, and that MTTR became failed deployment recovery time. The pairing is the point: DORA's own reading is that speed and stability are not a trade-off, so a team cannot win by deploying faster while breaking more.

| Metric | What it diagnoses | Common false fix |
|---|---|---|
| Deployment frequency | Batch size and pipeline friction | Deploying an empty change |
| Lead time for changes | Review queue and manual gates | Measuring from merge instead of commit |
| Change fail rate | Test and review quality | Reclassifying incidents |
| Failed deployment recovery time | Detectability and rollback path | Restarting until it works |
| Deployment rework rate | Whether incidents turn into unplanned deploys | Hotfixing instead of fixing the cause |

Measure them from pipeline and incident data, not from self-report.

## Contracts as a deliverable

Every interface you publish is a promise to someone you do not control:

- **HTTP APIs**: describe them with [OpenAPI](https://spec.openapis.org/oas/latest.html), version them with [semantic versioning](https://semver.org/), and treat additive change as the default.
- **Event streams**: describe channels, payloads and headers with [AsyncAPI](https://www.asyncapi.com/docs), and treat schema evolution as a first-class problem (see [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)).
- **Errors**: return a stable, machine-readable error shape. RFC 9457 Problem Details is the standard for HTTP APIs ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)).

A contract that is not in version control and not tested against consumers is documentation, and documentation drifts.

## Definition of done that survives contact with production

1. Tests at the right size for the risk, and they fail when the behaviour breaks.
2. The change is observable: a log line, metric or trace that shows it working.
3. Rollback is a deploy of the previous artifact, not a manual undo.
4. Configuration change is versioned and reviewable, never a console edit.
5. The runbook or decision record is updated when the change alters an operational assumption.

## Sources

- [Google engineering practices: code review](https://google.github.io/eng-practices/review/), Google. Supports: what code review is expected to check.
- [Trunk Based Development](https://trunkbaseddevelopment.com/). Supports: short-lived branches and release from trunk.
- [The Twelve-Factor App](https://12factor.net/). Supports: configuration, statelessness, disposability, logs.
- [DORA's software delivery metrics](https://dora.dev/guides/dora-metrics-four-keys/), DORA. Supports: the throughput and instability split, the three and two metrics in each group, the statement that speed and stability are not a trade-off, and the note that the five-metric model replaced the original four keys.
- [Continuous Delivery](https://continuousdelivery.com/), Farley and Humble. Supports: deployment pipelines and release as a repeatable process.
- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html), OpenAPI Initiative. Supports: the interface description format used for HTTP contracts.
- [AsyncAPI documentation](https://www.asyncapi.com/docs), AsyncAPI Initiative. Supports: interface descriptions for event-driven contracts.
- [Semantic Versioning 2.0.0](https://semver.org/). Supports: major, minor and patch as the meaning of a version number.
- [RFC 9457: Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457.html), IETF. Supports: problem details as a standard error body.

## Related

- [04-testing-strategy-and-test-design.md](04-testing-strategy-and-test-design.md)
- [../07-enterprise-architecture/04-governance-guardrails-and-platform-engineering.md](../07-enterprise-architecture/04-governance-guardrails-and-platform-engineering.md)
- [../13-reliability-and-observability/01-slos-error-budgets-and-alerting.md](../13-reliability-and-observability/01-slos-error-budgets-and-alerting.md)

## Related skills

- [`commit-standards`](../../skills/software-engineering/commit-standards/SKILL.md)
- [`git-workflows`](../../skills/tools-integrations/git-workflows/SKILL.md)
- [`husky`](../../skills/tools-integrations/husky/SKILL.md)
- [`devops-cicd`](../../skills/software-engineering/devops-cicd/SKILL.md)
