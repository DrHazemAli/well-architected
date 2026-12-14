# Instrumentation with OpenTelemetry

## Which distro

| Language | Recommended for new code | Package | Notes |
|---|---|---|---|
| .NET | Microsoft OpenTelemetry Distro | `Microsoft.OpenTelemetry` | Existing `Azure.Monitor.OpenTelemetry.AspNetCore` users need no immediate action |
| Python | Microsoft OpenTelemetry Distro | `microsoft-opentelemetry` | Older package: `azure-monitor-opentelemetry` |
| Node.js | Microsoft OpenTelemetry Distro | `@microsoft/opentelemetry` | Classic Node.js 2.x SDK is retired |
| Java | Azure Monitor OpenTelemetry Distro | Java agent | Not covered by the Microsoft distro |

Rules:

- Initialize exactly one distro per process. Never combine a distro with a classic Application Insights SDK.
- The classic .NET Application Insights SDK 2.x retires on 31 March 2027; plan migration now.
- The Application Insights resource must be workspace-based.

## Minimal setup

### .NET (ASP.NET Core)

```csharp
using Azure.Identity;
using Microsoft.OpenTelemetry;

var builder = WebApplication.CreateBuilder(args);
builder.UseMicrosoftOpenTelemetry(o =>
{
    o.Exporters = ExportTarget.AzureMonitor;
    o.AzureMonitor.Credential = new DefaultAzureCredential();
});
var app = builder.Build();
app.MapGet("/", () => "ok");
app.Run();
```

Existing apps on the Azure Monitor distro use:

```csharp
builder.Services.AddOpenTelemetry().UseAzureMonitor(options =>
{
    options.Credential = new DefaultAzureCredential();
});
```

### Python

```python
import os
from azure.identity import DefaultAzureCredential
from microsoft.opentelemetry import use_microsoft_opentelemetry

use_microsoft_opentelemetry(
    enable_azure_monitor=True,
    azure_monitor_connection_string=os.environ["APPLICATIONINSIGHTS_CONNECTION_STRING"],
    azure_monitor_exporter_credential=DefaultAzureCredential(),
)
```

Call it once, as early as possible, before importing the libraries you want instrumented.
Existing apps on the older package call `configure_azure_monitor()` from `azure.monitor.opentelemetry`.

### Node.js (TypeScript)

```typescript
import { useMicrosoftOpenTelemetry } from "@microsoft/opentelemetry";

useMicrosoftOpenTelemetry({
  azureMonitor: {
    azureMonitorExporterOptions: {
      connectionString: process.env.APPLICATIONINSIGHTS_CONNECTION_STRING,
    },
  },
});
```

Load this module before the rest of the application so instrumentation can patch libraries.

## Configuration that matters

| Setting | Purpose |
|---|---|
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Where to send telemetry. Recommended for production over hard-coding. |
| `OTEL_SERVICE_NAME` | Becomes the cloud role name (`AppRoleName`) with `service.namespace` if set. |
| `OTEL_RESOURCE_ATTRIBUTES` | Sets `service.namespace`, `service.instance.id` (role instance), deployment environment and other resource attributes. |
| `OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG` | Sampler selection and argument (see Sampling). |

Example for a container:

```bash
APPLICATIONINSIGHTS_CONNECTION_STRING="<from Key Vault or app settings>"
OTEL_SERVICE_NAME="orders-api"
OTEL_RESOURCE_ATTRIBUTES="service.namespace=shop,deployment.environment=prod"
```

The connection string is not a secret in the sense of granting read access, but treat it as
configuration owned by infrastructure code. With Entra-only ingestion, a leaked connection string
cannot be used to send data without a valid token.

## Microsoft Entra authentication for ingestion

1. Disable local authentication on the Application Insights resource (`DisableLocalAuth: true`), or enforce it with the built-in policy "Application Insights components should block non-Azure Active Directory based ingestion".
2. Give the app's managed identity the **Monitoring Metrics Publisher** role on the Application Insights resource.
3. Pass a credential to the distro (`DefaultAzureCredential` or `ManagedIdentityCredential`). Tokens use the `https://monitor.azure.com` audience.
4. For autoinstrumentation on App Service or Functions, set `APPLICATIONINSIGHTS_AUTHENTICATION_STRING` to `Authorization=AAD` (system-assigned identity) or `Authorization=AAD;ClientId=<client-id>` (user-assigned identity).

Bicep for the role assignment (role definition ID for Monitoring Metrics Publisher):

```bicep
resource publisher 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(appInsights.id, appIdentity.id, '3913510d-42f4-4e42-8a64-420c390055eb')
  scope: appInsights
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '3913510d-42f4-4e42-8a64-420c390055eb')
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}
```

## Sampling

- The Microsoft distro for .NET, Node.js and Python defaults to **rate-limited sampling of 5 traces per second**.
- Fixed-percentage example (Node.js and Python via environment variables):

  ```bash
  OTEL_TRACES_SAMPLER="microsoft.fixed_percentage"
  OTEL_TRACES_SAMPLER_ARG=0.1     # keep 10% of traces
  ```

  Rate-limited example: `OTEL_TRACES_SAMPLER="microsoft.rate_limited"` with `OTEL_TRACES_SAMPLER_ARG=1.5` traces per second.
- For .NET with `Microsoft.OpenTelemetry`, configure sampling in code; Java has its own configuration.
- Metrics are never sampled.
- Trace-based log sampling (dropping logs whose trace was not sampled) is on by default in .NET and off by default in Node.js and Python for the Microsoft distro.
- Ingestion sampling on the Application Insights resource is a fallback when you cannot change the app; it does not reduce network traffic from the app.
- Sampling decisions are made per trace, so a sampled request keeps its dependencies and exceptions together.

Check what was retained (classic table names, scoped to the Application Insights resource):

```kusto
union requests, dependencies, pageViews, browserTimings, exceptions, traces
| where timestamp > ago(1d)
| summarize RetainedPercentage = 100 / avg(itemCount) by bin(timestamp, 1h), itemType
```

## How spans become Application Insights telemetry

| OpenTelemetry span kind (.NET `ActivityKind`) | Application Insights type | Workspace table |
|---|---|---|
| Server, Consumer | Request | `AppRequests` |
| Client, Producer, Internal | Dependency | `AppDependencies` |

- `StartActivity` defaults to `Internal`; set `Server` or `Consumer` for work that starts a unit of processing (for example a message handler without auto-instrumentation) so it shows as a request.
- Logs go to `AppTraces`, exceptions to `AppExceptions`, custom events to `AppEvents` (`customEvents` in the classic schema). With the Microsoft distro for .NET, an `ILogger` message with the `microsoft.custom_event.name` attribute becomes a custom event.
- All telemetry in one trace shares an operation ID (`OperationId` in workspace tables), which is what the end-to-end transaction view and the application map rely on.

## Distributed tracing checklist

- Every hop uses an OpenTelemetry-instrumented client and server library (HTTP, gRPC, Service Bus, Event Hubs SDKs) so context flows automatically.
- Custom transports (raw sockets, custom queue envelopes) inject and extract trace context explicitly with the OpenTelemetry propagator API.
- Asynchronous messaging: confirm that the consumer span links to or continues the producer trace; check one message end to end.
- Every service sets a distinct `OTEL_SERVICE_NAME`.
- Gateways and proxies (API Management, Application Gateway, Front Door) do not strip trace headers.

## What not to send

- Request and response bodies, tokens, connection strings, keys.
- Personal data beyond what the purpose requires. Use processors (span processors, log filters) to drop or mask attributes before export.
- High-cardinality values as metric dimensions (user IDs, request IDs); put them on spans or logs instead.
