# Designing the health model

## Vocabulary

| Term | Meaning |
|------|---------|
| Health modeling | Using business context to interpret monitoring data as health states |
| Health model | A graph of logical entities and their relationships; each node has a health state definition |
| Health entity | A unit of the system, a logical group of entities, or the whole system |
| Health state | A defined, measurable status (Healthy, Degraded, Unhealthy) |
| Health signal | A data stream that shows how an entity behaves (metric, log query, probe, trace-derived) |
| Model of models | A higher-level model whose nodes are other health models |

Monitoring data + domain information = health data.

## Process

Design activities:

1. Evaluate the workload architecture.
2. Gather dependencies and functional and nonfunctional requirements.
3. Define SLOs, SLIs and service health objectives (health you want over an aggregated period).
4. Review available metrics, logs, traces, probes and alerts.
5. Map attributes to those signals.

Modeling activities:

1. Add entities.
2. Create entity health signals.
3. Add entity health relationships.
4. Create alerts for state transitions.
5. Visualize the model.

## Example layering (e-commerce)

```text
Contoso Shop (workload)
├── List catalog items (flow)            ── required ── Frontend, Catalog API
├── Add comment (flow)                   ── required ── Frontend, Catalog API, Background processor
└── Place order (flow)                   ── required ── Frontend, Order API, Order queue, Payments
     Frontend        ── required ── Blob Storage, Catalog API
     Catalog API     ── required ── Cosmos DB, Key Vault, Service Bus
     Order queue     signals: queue depth, oldest message age, dead-letter count
```

If the order queue's depth and oldest-message age cross their Degraded thresholds while
dead-letter count stays Healthy, the queue, the order flow and the workload root become Degraded;
everything else stays Healthy. That is the kind of precise statement the model should produce.

## Entity definition example

From Microsoft's guidance, for a VM entity:

- **Healthy**: key nonfunctional requirements met, for example 95% of requests processed within
  500 ms; resources used optimally; user experience as expected.
- **Degraded**: not performing optimally but operational, for example disk throttling; users may
  see slower responses.
- **Unhealthy**: degradation beyond tolerated limits; resources unresponsive or unavailable; user
  experience severely affected.

Write every entity's definition in this form, with numbers.

## Choosing signals

| Signal kind | Examples | Notes |
|-------------|----------|-------|
| Platform metrics | CPU, memory, network in/out, disk operations | Distinguish transient from persistent faults |
| Application logs | Structured logs at service boundaries with correlation IDs | Log asynchronously; separate app logs from audit |
| Traces | End-to-end latency per flow | Essential for root cause analysis |
| Probes | External synthetic checks, health endpoints | Structural (internal) vs functional (externally visible) monitoring |
| Queue/backlog | Depth, oldest message age, dead letters | Completion health for asynchronous flows |
| Security | Active security alerts | Can be a health signal too |
| Usage | Request volume per flow | A sudden drop with no errors can mean users cannot reach you |

Guidance:

- Start with few signals; add only those that change decisions.
- Pick thresholds that reflect the normal pattern; static thresholds tuned for steady load fail at
  peaks.
- Account for fallbacks: a cache outage shifts reads to the database, which then shows higher
  load and latency. Model that relationship so the database alert is explained.

## Roll-up rules

| Edge type | Child Unhealthy → parent | Child Degraded → parent |
|-----------|--------------------------|-------------------------|
| Required | Unhealthy | Degraded |
| Fallback (works) | Degraded | Healthy or Degraded (choose and document) |
| No impact | unchanged | unchanged |

Redundancy policies:

| Topology | Policy example |
|----------|----------------|
| Active-active, automatic failover, 3 regions | Flow Degraded when 1 region is Unhealthy; Unhealthy when remaining regions cannot carry the load |
| Active-active with regional affinity (users pinned to a region) | A regional failure is an outage for that region's users; model per-region flows |
| Active-passive | Track standby readiness separately; standby unavailable → system Degraded |

## Alerting with the model

- Alert on transitions to Degraded and Unhealthy for flows and key components.
- Route business-flow alerts to application owners and product managers; component alerts to
  operators.
- Without a model, one alert rule per metric leads to alert storms. With a model, one flow alert
  replaces many resource alerts.

## Visualization

- Tables or graphs for current state and history.
- Green/amber/red plus the state name, for accessibility.
- Role-specific views: operations, security, database administrators each see their subset.
- Build models around ownership boundaries; let platform teams own the platform model and
  application teams reference it.

## Maintenance

- Manage the model as code (IaC), versioned with the workload.
- Review signals, thresholds and dependencies whenever the workload changes.
- Keep about 30 days of health history; archive longer only with the model's configuration state.
- Health data is a good input for trend analysis and AIOps later.
