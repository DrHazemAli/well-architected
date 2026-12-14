---
name: foundry-observability
description: >-
  Instruments and monitors Microsoft Foundry apps and agents: server-side agent tracing, client-side
  OpenTelemetry tracing in Python and C#, Application Insights connection, GenAI spans, content
  recording and PII, model deployment metrics (tokens, latency, PTU utilization), diagnostic logs,
  the Agent Monitoring Dashboard, alerts and token cost tracking. Use when the user asks to trace,
  debug, monitor or log a Foundry agent or model, track token usage or cost, or set up production
  monitoring and alerts.
license: MIT
metadata:
  category: microsoft-foundry
  version: "1.0.0"
  tags: "microsoft-foundry, azure, observability, opentelemetry, tracing, application-insights, azure-monitor, token-usage, cost, monitoring"
---

# Foundry observability

Observability for Foundry workloads has three layers: **traces** (what an agent or app did, span by
span: model calls, tool calls, decisions), **metrics** (tokens, requests, latency, availability,
provisioned utilization per deployment) and **quality signals** (evaluation scores and red team
results over production traffic). Foundry stores traces in the Application Insights resource
connected to the project, using OpenTelemetry semantic conventions; deployment metrics live in Azure
Monitor. Good work here turns on server-side tracing on day one, adds client-side spans that tie model
calls to your own requests, keeps prompts and personal data out of telemetry by default, and alerts on
the few signals that predict user pain and cost.

## When to use

- Connecting Application Insights to a Foundry project and viewing agent traces.
- Adding OpenTelemetry tracing to an app that calls Foundry agents or models (Python or .NET).
- Deciding whether to record prompt and response content in traces, and how to protect it.
- Building dashboards and alerts for tokens, latency, errors, 429s and PTU utilization.
- Tracking token consumption and cost per deployment, agent or tenant.
- Setting up the Agent Monitoring Dashboard and production monitoring.

## When not to use

- General Azure Monitor, Log Analytics and alerting design: use `azure-observability`.
- Evaluator choice, continuous evaluation rules and red teaming: use `foundry-evaluation`.
- Platform-neutral logging and metrics practices: use `monitoring-logging`.
- Quota sizing and deployment types: use `foundry-models`.

## Core principles

1. **Server-side first.** After you connect Application Insights, Foundry traces prompt agents, hosted agents and workflows automatically, with no code change.
2. **One trace per user request.** Wrap your request handling in a span so model, tool and agent spans line up under it; propagate trace context across services.
3. **Content is opt-in.** Prompts, tool arguments and outputs are captured only when content recording is enabled; enable it in development, and in production only with redaction, access control and retention that match your data policy.
4. **Telemetry is production data.** Same RBAC, retention and residency rules as your logs; no secrets or tokens in prompts, tool arguments or span attributes.
5. **Measure tokens where they are billed.** Deployment metrics (`InputTokens`, `OutputTokens`, `TotalTokens`) are the source of truth for consumption; add your own attributes (tenant, feature) on spans to attribute cost.
6. **Preview means preview.** Client-side tracing and GenAI instrumentation are experimental preview; the Agent Monitoring Dashboard metrics, recurring evaluations and alerts are preview. Expect span names and attributes to change.

## Workflow

1. **Connect Application Insights** to the project: Foundry portal **Build > Agents > Traces > Connect** (or **Manage > Project details > Connected resources**). Choose a resource whose region and retention satisfy the same data rules as the project.
2. **Grant read access.** **Log Analytics Reader** on the Application Insights resource (plus **Privileged Monitoring Data Reader** if tables are protected); **Monitoring Reader** for metrics; **Monitoring Contributor** to configure diagnostic settings. Use Entra groups.
3. **Verify server-side traces.** Run the agent once, open **Traces**, search by response ID or trace ID; traces in the portal cover the last 90 days.
4. **Add client-side tracing** in your app (code below): export to Application Insights with Entra ID, wrap requests in spans, add attributes such as tenant and feature, and set sampling for high volume.
5. **Decide on content recording** per environment. Default off in production. If you must capture content, redact personal data before export and restrict who can query it.
6. **Collect deployment metrics and logs.** Metrics arrive automatically; add a diagnostic setting on the Foundry resource for `RequestResponse` and `Audit` logs to a Log Analytics workspace only if you need them (ingestion is billed).
7. **Build the dashboard and alerts**: availability, 429 rate, latency (time to response for streaming), token totals per deployment, `ProvisionedUtilization`, agent run success rate, evaluation scores. See the decision guide for thresholds to start from.
8. **Enable the Agent Monitoring Dashboard** (preview) and continuous evaluation (`foundry-evaluation`) for agents in production.
9. **Track cost**: budgets and alerts in Cost Management per resource group or tag, token metrics split by `ModelDeploymentName`, and turn off playground evaluators you do not need (they are billed).
10. **Review monthly**: noisy alerts, unused deployments, telemetry volume and retention cost.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Prompt or hosted agents in Foundry | Server-side tracing (connect Application Insights) | Automatic, GA for prompt, hosted and external agents |
| Your app calls agents or models and you need end-to-end traces | Client-side tracing with `AIProjectInstrumentor` (Python) or `Azure.AI.Projects.*` activity sources (.NET) | Connects your request span to Foundry spans (preview) |
| Agents built with Agent Framework, LangChain, LangGraph or OpenAI Agents SDK | The framework's OpenTelemetry integration to the same Application Insights | Foundry tracing supports these frameworks |
| Agents running outside Foundry | Register them and emit OpenTelemetry GenAI semantic conventions to the same Application Insights | Monitor tab and continuous evaluation then work for them |
| Local debugging | Console exporter or Foundry Toolkit for VS Code with an OTLP collector | No cloud telemetry needed |
| High request volume | Sampling (Python `OTEL_TRACES_SAMPLER`; .NET distro defaults to 5 traces per second) | Controls ingestion cost; metrics are never sampled |
| Need exact token totals for billing | Azure Monitor deployment metrics | Measured at the service, not sampled |
| Starting alert thresholds for agents | Run success rate below 95%, latency above 10 seconds (dashboard guidance) | Points Microsoft calls out as worth investigating; tune to your SLOs |
| PTU deployments | Alert on `ProvisionedUtilization` approaching 100% | At 100% or above, calls return 429 |

## Patterns and anti-patterns

### Client-side tracing to Application Insights (Python, preview)

```python
# pip install azure-ai-projects azure-identity opentelemetry-sdk \
#   azure-core-tracing-opentelemetry azure-monitor-opentelemetry
import os
os.environ["AZURE_EXPERIMENTAL_ENABLE_GENAI_TRACING"] = "true"   # before instrumenting
# Leave OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT unset in production.

from azure.ai.projects import AIProjectClient
from azure.ai.projects.telemetry import AIProjectInstrumentor
from azure.identity import DefaultAzureCredential
from azure.monitor.opentelemetry import configure_azure_monitor
from opentelemetry import trace

project = AIProjectClient(endpoint=os.environ["FOUNDRY_PROJECT_ENDPOINT"],
                          credential=DefaultAzureCredential())
configure_azure_monitor(
    connection_string=project.telemetry.get_application_insights_connection_string())
AIProjectInstrumentor().instrument(enable_content_recording=False)

tracer = trace.get_tracer("support-api")

def answer(tenant_id: str, question: str) -> str:
    with tracer.start_as_current_span("support.answer") as span:
        span.set_attribute("app.tenant_id", tenant_id)   # IDs, not personal data
        openai = project.get_openai_client(agent_name="support-agent")
        response = openai.responses.create(input=question)
        return response.output_text
```

### Client-side tracing to Application Insights (C#)

```csharp
// dotnet add package Azure.AI.Projects
// dotnet add package Azure.Identity
// dotnet add package OpenTelemetry
// dotnet add package Azure.Monitor.OpenTelemetry.Exporter
using System.Diagnostics;
using Azure.Identity;
using Azure.Monitor.OpenTelemetry.Exporter;
using OpenTelemetry;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

AppContext.SetSwitch("Azure.Experimental.EnableGenAITracing", true);
// Do not set "Azure.Experimental.TraceGenAIMessageContent" in production.

DefaultAzureCredential credential = new();
using TracerProvider tracerProvider = Sdk.CreateTracerProviderBuilder()
    .AddSource("Azure.AI.Projects.*")
    .AddSource("SupportApi")
    .SetResourceBuilder(ResourceBuilder.CreateDefault().AddService("support-api"))
    .AddAzureMonitorTraceExporter(options =>
    {
        options.ConnectionString =
            Environment.GetEnvironmentVariable("APPLICATIONINSIGHTS_CONNECTION_STRING");
        options.Credential = credential;   // Entra ID authentication for ingestion
    })
    .Build();

using ActivitySource source = new("SupportApi");
using (Activity? activity = source.StartActivity("support.answer"))
{
    activity?.SetTag("app.tenant_id", "tenant-42");
    // Call the agent with AIProjectClient here (see foundry-agents); its spans nest under this one.
}
```

In ASP.NET Core, register the tracer provider through dependency injection (see `azure-observability`
for the Azure Monitor OpenTelemetry distro) instead of building it by hand.

### Token usage per deployment (KQL, after a diagnostic setting exports metrics)

```kusto
AzureMetrics
| where MetricName in ("InputTokens", "OutputTokens", "TotalTokens")
| summarize Tokens = sum(Total) by MetricName, bin(TimeGenerated, 1h)
| order by TimeGenerated asc
```

Use metrics explorer with **Add splitting** on `ModelDeploymentName` or `ModelVersion` to see tokens
by deployment; usage metrics do not carry `StatusCode` or `OperationName`.

### Do and don't

- ✅ Put tenant, feature and agent version on your own spans so cost and failures can be attributed.
- ✅ Keep the Application Insights resource in the same data boundary as the Foundry project.
- ✅ Treat trace search results as sensitive; restrict Log Analytics access to the people who need it.
- ✅ Alert on symptoms (availability, latency, 429 rate, run success, evaluation drops), not on every metric.
- ❌ Enabling content recording in production "temporarily" and forgetting it.
- ❌ Putting user emails, names or prompts into span attributes or custom dimensions.
- ❌ Sending `RequestResponse` logs to Log Analytics without checking what the schema contains and what ingestion costs.
- ❌ Reading cost only from the invoice; Cost Management data lags by about five hours, metrics are near real time.

## Checklist

- [ ] Application Insights connected to every Foundry project; traces visible after a test run.
- [ ] Read roles granted through groups (Log Analytics Reader, Monitoring Reader); no broad Contributor for viewers.
- [ ] Client-side tracing exports with Entra ID; request spans wrap model and agent calls.
- [ ] Content recording off in production, or on with documented redaction, access control and retention.
- [ ] No secrets, tokens or personal data in prompts sent to telemetry, tool arguments or span attributes.
- [ ] Sampling configured for high-volume services; metrics used for totals.
- [ ] Alerts: availability, 429s, latency, `ProvisionedUtilization` (PTU), agent run success, evaluation score drops.
- [ ] Token usage dashboard by deployment and by tenant/feature attribute; budgets and cost alerts set.
- [ ] Playground evaluators disabled where not needed; continuous evaluation capped.
- [ ] Retention for Application Insights and Log Analytics matches policy.

## Sharp edges

- **No traces appear.** Application Insights not connected, no new traffic, or missing roles. Generate traffic, wait a few minutes, refresh; check Log Analytics Reader and Privileged Monitoring Data Reader.
- **Client-side spans missing.** `AZURE_EXPERIMENTAL_ENABLE_GENAI_TRACING` (Python) or the `Azure.Experimental.EnableGenAITracing` switch (.NET) set after instrumentation, a missing package such as `azure-core-tracing-opentelemetry`, or the `Azure.AI.Projects.*` source not added.
- **Experimental conventions.** GenAI spans and attributes may change between SDK versions; pin versions and re-check dashboards and KQL after upgrades.
- **Content recording leaks data.** It captures user inputs, model outputs and tool arguments and results. Redact before export; deleting from telemetry later is harder than not collecting.
- **Workflow agent tracing is preview** while prompt, hosted and external agent tracing are GA.
- **Latency metrics for streaming.** `TimeToResponse` and `NormalizedTimeBetweenTokens` apply to provisioned deployments; for Standard deployments measure time to first token in your client span.
- **Diagnostic settings are per resource** and data can take up to 15 minutes to appear; Log Analytics ingestion is billed.
- **Dashboard data and billing follow Application Insights** retention and pricing, not Foundry's.
- **Playground evaluations are on by default** in Foundry projects and are billed by consumption.

## Related skills

- `azure-observability` — Azure Monitor, Application Insights, Log Analytics, alert design.
- `foundry-agents` — the agents being traced.
- `foundry-evaluation` — continuous evaluation and red teaming signals on the dashboard.
- `foundry-models` — deployment metrics, quota and PTU.
- `foundry-safety-guardrails` — logging guardrail annotations without raw content.
- `ai-application-security`, `azure-identity-security` — protecting telemetry that holds prompts.
- `monitoring-logging` — general SLOs, alerting and log hygiene.
- `azure-ai-apps` — the overall AI architecture the telemetry covers (gateway, RAG, baseline chat).

## Reference files

| File | Read it when |
|---|---|
| [references/metrics-and-alerts.md](references/metrics-and-alerts.md) | Choosing metrics, dimensions, log categories, alert rules and cost tracking queries |

## Sources

- [Observability in generative AI](https://learn.microsoft.com/azure/foundry/concepts/observability) — pillars, lifecycle, playground evaluation billing.
- [Set up tracing for AI agents in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/observability/how-to/trace-agent-setup) — connecting Application Insights, server-side tracing, roles, privacy.
- [Add client-side tracing to Foundry agents](https://learn.microsoft.com/azure/foundry/observability/how-to/trace-agent-client-side) — Python instrumentation, environment variables, .NET activity sources, preview status.
- [Azure AI Projects client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/ai.projects-readme) — GenAI tracing switches, Azure Monitor exporter sample.
- [Azure Monitor Exporter client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/monitor.opentelemetry.exporter-readme) — `AddAzureMonitorTraceExporter`, Entra ID credential.
- [Configure OpenTelemetry in Application Insights](https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-configuration) — sampling options and defaults.
- [Monitor model deployments in Foundry Models](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/monitor-models) — metrics, dimensions, diagnostic settings, roles.
- [Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard) — dashboard metrics, thresholds, prerequisites.
