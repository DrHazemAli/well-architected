---
title: Observability and Telemetry
folder: 13-reliability-and-observability
order: 3
sources_verified: 2026-12-14
---

# Observability and Telemetry

Observability is the ability to answer new questions about a running system without shipping new code, and the practical test is whether you can find the failing hop in minutes from the telemetry you already collect.

> **The principle I use here.** Telemetry must explain causality, not just activity. A graph that cannot answer why is decoration. See [Causal observability and trace evidence](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/02-causal-observability-and-trace-evidence.md). The runtime view is in [The hidden architecture of nano-architectures](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-architecture-of-nano-architectures/4493391).

## The three signals, and what each is for

| Signal | Answers | Cost driver |
|---|---|---|
| Metrics | Is it broken, how bad, since when | Series cardinality |
| Logs | What exactly happened in this case | Volume and retention |
| Traces | Where the time went across services | Sampling rate |

The common failure is using one signal for all three questions: logs for alerting (expensive and slow), metrics for debugging a single request (impossible), traces as an audit log (they are sampled).

## Instrument with OpenTelemetry

OpenTelemetry is the vendor-neutral standard: an API, SDKs per language, a collector, and a set of semantic conventions that give attributes consistent names (`http.request.method`, `service.name`, and `db.system.name`, which is the current database attribute: `db.system` now sits in the registry's deprecated group). The payoff is portability between backends and consistency between services written by different teams.

Practical guidance:

- **Resource attributes** on every signal: service name, version, environment, instance, tenant where appropriate.
- **Trace context propagation** across every boundary, including message headers, so an asynchronous consumer's work joins the producer's trace.
- **Semantic conventions instead of bespoke attribute names**, so dashboards and alerts work across services.
- **The collector as the control point**: the OpenTelemetry collector documentation describes it as the place for retries, batching, encryption and filtering of sensitive data, so that handling sits there rather than in each application. Sampling and routing are configured in the same component, though those pages were not read in this pass.

## Structured logs

Log JSON with stable keys, and treat the log as an event rather than a sentence:

```json
{"ts":"2026-12-14T09:12:03Z","level":"warn","service":"billing","trace_id":"...","tenant":"t-8842",
 "event":"payment_authorisation_timeout","provider":"acme-pay","attempt":2,"elapsed_ms":3200}
```

Rules that keep logs useful and cheap:

- Log decisions and state transitions, not every function entry.
- Include the correlation or trace id in every line so logs and traces join.
- Never log secrets, tokens, full card numbers or personal data; redact at the logger.
- Set retention per class: days for debug, months for audit, and put audit events in an append-only store rather than the log pipeline.

## Cardinality and sampling

Metrics explode when a label has unbounded values. User ids, request ids, tenant ids and full URLs as metric labels will eventually take down the metrics backend. Keep labels bounded, and put high-cardinality detail in traces and logs.

For traces, head sampling (decide at the start) is cheap but may miss rare failures; tail sampling (decide after the trace completes) can keep every error and slow trace while dropping routine ones. Most production setups combine a low head rate with tail-based retention of errors.

## Dashboards and alerting that earn their place

- **RED** (rate, errors, duration) for request-serving services; **USE** (utilization, saturation, errors) for resources. Both are standard shorthand and map directly onto the four golden signals.
- **One dashboard per service**, built from the SLO definitions, plus one per incident type.
- **Alerts on symptoms**, with the burn-rate approach in [01-slos-error-budgets-and-alerting.md](01-slos-error-budgets-and-alerting.md).
- **Every dashboard has an owner**, or it becomes a screenshot in a slide deck.

## The observability test

Take an incident you had last quarter and ask, from telemetry alone:

1. Which user journey was affected, and how many users?
2. Which hop or dependency was responsible?
3. When did it start, and what changed at that time?
4. What was the tenant or cohort distribution?

If any answer requires a code change or a database query against production, that is the gap to close next. This is the practical meaning of "answer new questions without shipping new code".

## Cost control

Telemetry is a real line item. The levers, in order of effect: drop or sample noisy logs, aggregate metrics before storage, tail-sample traces, shorten retention for high-volume low-value data, and route audit data to cheap immutable storage. Cutting observability to save money is a false economy; cutting redundancy and noise is not.

## Sources

- [What is OpenTelemetry](https://opentelemetry.io/docs/what-is-opentelemetry/) and [semantic conventions](https://opentelemetry.io/docs/concepts/semantic-conventions/), OpenTelemetry. Supports: standard instrumentation and attribute naming.
- [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/), Google SRE book. Supports: the four golden signals and symptom-based alerting.
- [Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/), Google SRE workbook. Supports: SLI, SLO, SLA definitions; burn-rate alerting over multiple windows.
- [The Twelve-Factor App: Logs](https://12factor.net/logs), Adam Wiggins. Supports: logs as event streams.
- [Azure Monitor OpenTelemetry](https://learn.microsoft.com/en-us/azure/azure-monitor/app/opentelemetry-overview), Microsoft. Supports: exporting OpenTelemetry traces, metrics and logs to Azure Monitor.
## Related

- [01-slos-error-budgets-and-alerting.md](01-slos-error-budgets-and-alerting.md)
- [04-incident-response-and-learning.md](04-incident-response-and-learning.md)
- [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)

## Related skills

- [`observability-engineering`](../../skills/software-engineering/observability-engineering/SKILL.md)
- [`monitoring-logging`](../../skills/tools-integrations/monitoring-logging/SKILL.md)
- [`azure-observability`](../../skills/cloud/microsoft/azure/azure-observability/SKILL.md)
- [`foundry-observability`](../../skills/cloud/microsoft/microsoft-foundry/foundry-observability/SKILL.md)
