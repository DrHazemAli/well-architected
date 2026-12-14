# Metrics, logs and alerts for Foundry workloads

From "Monitor model deployments in Foundry Models", "Monitor agents with the Agent Monitoring
Dashboard", "Set up tracing for AI agents" and "Add client-side tracing" on Microsoft Learn.

## Deployment metrics (Azure Monitor, category "Models")

| Metric | Unit | Applies to | Use |
|---|---|---|---|
| `ModelAvailabilityRate` | % | All | (calls - server errors) / calls; server error = HTTP 5xx |
| `ModelRequests` | Count | All | Split by `StatusCode` to see 429s and 5xx |
| `TimeToResponse` | ms | PTU, PTU-managed | Latency for streaming requests |
| `NormalizedTimeBetweenTokens` | ms | PTU, PTU-managed | Generation speed for streaming |
| `InputTokens`, `OutputTokens`, `TotalTokens` | Count | PTU, PTU-managed, standard | Consumption and cost |
| `TokensCacheMatchRate` | % | PTU, PTU-managed | Prompt cache effectiveness |
| `ProvisionedUtilization` | % | PTU, PTU-managed | At or above 100% calls return 429 |
| `ProvisionedConsumedTokens` | Count | PTU, PTU-managed | Total minus cached tokens |

Dimensions: `ApiName`, `OperationName`, `Region`, `StreamType`, `ModelDeploymentName`, `ModelName`,
`ModelVersion`, `StatusCode` (usage metrics lack `OperationName`, `StreamType`, `StatusCode`).
Metrics need no configuration; the older "Azure OpenAI" category is superseded by "Models".

## Logs (diagnostic setting to Log Analytics)

| Category | Contains |
|---|---|
| `RequestResponse` | Each inference request and response with status and latency |
| `Trace` | Detailed debugging logs for inference calls |
| `Audit` | Deployments, configuration and access control changes |

Collect only the categories you need (ingestion is billed); check the schema before assuming whether
prompt content is included. Data can take up to 15 minutes to appear.

## Starter alert set

| Signal | Source | Starting rule (tune to your SLOs) |
|---|---|---|
| Availability | `ModelAvailabilityRate` | Below your availability SLO over 5–15 minutes |
| Throttling | `ModelRequests` split by `StatusCode` = 429 | Sustained share above what retries absorb |
| PTU saturation | `ProvisionedUtilization` | Approaching 100% |
| Agent run success | Agent Monitoring Dashboard (preview) | Below 95% warrants investigation |
| Agent latency | Agent Monitoring Dashboard (preview) | Above 10 seconds suggests throttling, slow tools or network |
| Quality drift | Continuous / scheduled evaluation scores | Drop below baseline thresholds |
| Security | Scheduled red team results | Any failed scan |
| Token spend | `TotalTokens` by deployment, Cost Management budgets | Above forecast for the period |

## Cost attribution

1. Tag Foundry resources (cost center, environment) and set Cost Management budgets with alerts.
2. Use one deployment per workload or tenant tier where attribution matters; split `TotalTokens` by
   `ModelDeploymentName`.
3. For shared deployments, add `app.tenant_id` and `app.feature` attributes on your request spans and
   count tokens per span from response usage in your code.
4. Include evaluation, red teaming and playground evaluation consumption in the AI budget.

## Content recording switches

| Runtime | Enable GenAI tracing | Record message content (development only) |
|---|---|---|
| Python | `AZURE_EXPERIMENTAL_ENABLE_GENAI_TRACING=true` | `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true` or `instrument(enable_content_recording=True)` |
| .NET | `AppContext.SetSwitch("Azure.Experimental.EnableGenAITracing", true)` | `AppContext.SetSwitch("Azure.Experimental.TraceGenAIMessageContent", true)` |

Other Python variables: `AZURE_TRACING_GEN_AI_INSTRUMENT_RESPONSES_API` (default true),
`AZURE_TRACING_GEN_AI_ENABLE_TRACE_CONTEXT_PROPAGATION` (default true when tracing is on),
`AZURE_TRACING_GEN_AI_TRACE_CONTEXT_PROPAGATION_INCLUDE_BAGGAGE` (default false),
`AZURE_TRACING_GEN_AI_INCLUDE_BINARY_DATA` (default false).

## Sources

- [Monitor model deployments in Foundry Models](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/monitor-models)
- [Monitor agents with the Agent Monitoring Dashboard](https://learn.microsoft.com/azure/foundry/observability/how-to/how-to-monitor-agents-dashboard)
- [Set up tracing for AI agents](https://learn.microsoft.com/azure/foundry/observability/how-to/trace-agent-setup)
- [Add client-side tracing to Foundry agents](https://learn.microsoft.com/azure/foundry/observability/how-to/trace-agent-client-side)
- [Azure AI Projects client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/ai.projects-readme)
