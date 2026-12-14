---
name: foundry-agents
description: >-
  Builds and reviews agents on Microsoft Foundry Agent Service (formerly Azure AI Foundry Agent
  Service): prompt, hosted and ephemeral agents, agent versions, conversations and the Responses API,
  tools (MCP, function calling, file search, code interpreter, Foundry IQ / Azure AI Search, OpenAPI,
  A2A, toolboxes), basic vs standard setup, bring-your-own resources, private networking and
  Microsoft Agent Framework for multi-agent work. Use when the user creates a Foundry agent, adds
  tools, migrates from threads/runs or connected agents, or secures agent infrastructure.
license: MIT
metadata:
  category: microsoft-foundry
  version: "1.0.0"
  tags: "microsoft-foundry, azure, foundry-agent-service, ai-agents, responses-api, mcp, function-calling, agent-framework, a2a, azure-ai-projects"
---

# Foundry Agent Service

Foundry Agent Service runs agents inside a Microsoft Foundry project. The current ("new Foundry")
model is built on the OpenAI-compatible **Responses API**: agents are named, versioned definitions;
conversations hold items; a response runs an agent against input. The older Assistants-style model
(agents with GUID IDs, threads, messages, runs) belongs to Foundry (classic). Good work here picks the
right agent type, keeps tools least-privileged, stores state where the organization needs it, and
uses the current SDK surface (`azure-ai-projects` 2.x for Python, `Azure.AI.Projects` for .NET).

## When to use

- Creating a prompt agent (model + instructions + tools) in a Foundry project, from code or `azd`.
- Running multi-turn chats with conversations and the Responses API, including streaming and `store: false`.
- Attaching tools: MCP servers, function calling, file search, code interpreter, Foundry IQ (Azure AI Search), web search, OpenAPI, A2A, toolboxes.
- Packaging your own agent code (Agent Framework, LangGraph, custom) as a **hosted agent**.
- Choosing basic or standard setup, bringing your own Cosmos DB, Storage and AI Search, and private networking.
- Migrating from classic agents (threads, runs, `create_agent`, connected agents) or from Foundry workflows.

## When not to use

- General generative AI architecture on Azure (RAG design, baseline chat architecture, AI gateway): use `azure-ai-apps`.
- Choosing model deployments, quota or fine-tuning: use `foundry-models`.
- Evaluating agent quality and safety: use `foundry-evaluation`. Guardrail configuration: use `foundry-safety-guardrails`. Tracing and dashboards: use `foundry-observability`.
- Agents on the Claude Agent SDK: use `claude-code-sdk`. Provider-neutral agent patterns: use `ai-ml-integration`.

## Core principles

1. **Use the current API surface.** Agents are identified by **name and version** (no GUID `AgentID`). Threads became conversations, messages became items, runs became responses, assistants became agent versions. Python `create_agent()` was removed in `azure-ai-projects` 2.0.0; use `agents.create_version()`.
2. **Pick the simplest agent type that works.** Prompt agents (declarative, hosted by Foundry) first; hosted agents only when you need your own code, framework or container; ephemeral agents (definition in app code, per request) when nothing needs to persist.
3. **Every tool is an attack surface.** Tool descriptions and outputs are untrusted input (indirect prompt injection). Require approval for high-risk MCP calls, restrict `allowed_tools`, validate function arguments, and give tool identities least privilege.
4. **Know where state lives.** Basic setup keeps conversations in Microsoft-managed storage for 60 days; standard setup keeps them in your Cosmos DB (`run-state-v1`, default TTL 60 days, adjustable). `store: false` persists nothing.
5. **Identity, not keys.** Use Microsoft Entra ID (`DefaultAzureCredential` locally, managed identity in Azure). Callers that only invoke agents get **Foundry Agent Consumer**; builders get **Foundry User**.
6. **Multi-agent orchestration lives in Microsoft Agent Framework.** Foundry workflows were a preview feature that Microsoft retired on December 1, 2026; connected agents have no direct replacement in the new API (the A2A tool is the documented path).
7. **Version, evaluate, then publish.** Each `create_version` snapshots a version; evaluate before promoting, and publish to get a stable endpoint and channels (Teams, Microsoft 365 Copilot).

## Workflow

1. **Clarify the job.** Ask: conversational or task-style? Which data and systems must the agent touch, with whose identity (agent identity, project managed identity, or the end user via OAuth identity passthrough)? Residency, retention and network isolation needs? Expected concurrency?
2. **Choose the agent type** with the decision guide below. Default to a prompt agent.
3. **Check the environment.** Confirm a Foundry resource and project (not a hub-based project), a model deployment whose model supports agents in that region (see `foundry-models`), and the setup type. For production with data-control requirements choose **standard setup** with your own Storage, Cosmos DB and Azure AI Search; add **private networking** if traffic must stay private.
4. **Assign roles.** Builders: Foundry User on the project. Apps that only call agents: Foundry Agent Consumer at project or agent scope. Platform team: Foundry Account Owner. Never Azure AI Developer for Foundry projects.
5. **Define the agent** in code (Python or C#) or with `azd`, with clear instructions and only the tools it needs. Keep the definition in source control.
6. **Add tools deliberately.** For each tool decide: built-in vs custom, auth method (project connection, managed identity, OAuth passthrough), approval policy, and data that leaves Azure. Function calling runs on your side and must complete within the run expiry.
7. **Run conversations.** Create a conversation per user session; check that a client-supplied conversation ID belongs to the caller before using it. Stream for chat UX; use background mode for long operations.
8. **Hand off** to `foundry-observability` (tracing on from day one), `foundry-evaluation` (agent evaluators, red teaming) and `foundry-safety-guardrails` (agent guardrail, Prompt Shields for indirect attacks).
9. **Publish and operate.** Publish the evaluated version; plan backup of agent definitions (they are code) and of conversation data if it must outlive the TTL.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Instructions + model + platform tools are enough | Prompt agent | No code or containers to run; versioned and governed by Foundry |
| You need custom orchestration, a framework (Agent Framework, LangGraph) or your own code | Hosted agent | Foundry runs your container with a managed endpoint, scaling and a dedicated agent identity |
| Definition lives in app code, nothing to persist | Ephemeral agent via Responses API | No agent resource to manage |
| Several agents must coordinate in explicit steps | Microsoft Agent Framework workflows (often in a hosted agent) | Foundry workflows retired on December 1, 2026; Agent Framework is the documented successor |
| One agent must call another agent across a boundary | A2A tool | Documented replacement for connected agents |
| Data must stay in your tenant, CMK required | Standard setup with your own Cosmos DB, Storage, AI Search | Basic setup uses platform-managed storage |
| No public network paths allowed | Standard setup with private networking (BYO VNet) | Keeps agent traffic in your network |
| Same tools shared by many agents or frameworks | Toolbox (single MCP-compatible endpoint) | Central auth, guardrails and versioning |
| Tool runs in your app or needs app-local state | Function calling | Executes client-side; you return `function_call_output` |
| Grounding on enterprise documents with ACLs | Foundry IQ (Azure AI Search) tool | Index-level control; see `azure-ai-apps` for retrieval design |
| Each turn must not be stored | `store: false` and client-side history | Nothing persisted in Foundry |

## Patterns and anti-patterns

### Create a prompt agent and chat (Python)

```python
# pip install "azure-ai-projects>=2.3.0" azure-identity
from azure.identity import DefaultAzureCredential
from azure.ai.projects import AIProjectClient
from azure.ai.projects.models import PromptAgentDefinition

endpoint = "https://<resource>.services.ai.azure.com/api/projects/<project>"
project = AIProjectClient(endpoint=endpoint, credential=DefaultAzureCredential())

agent = project.agents.create_version(
    agent_name="support-agent",
    definition=PromptAgentDefinition(
        model="<deployment-name>",
        instructions="Answer questions about our products. Say when you do not know.",
    ),
)
print(agent.name, agent.version)

openai = project.get_openai_client(agent_name=agent.name)
conversation = openai.conversations.create()
first = openai.responses.create(conversation=conversation.id, input="Which plans include SSO?")
print(first.output_text)
follow_up = openai.responses.create(conversation=conversation.id, input="And the price?")
print(follow_up.output_text)
```

### Same flow in C#

```csharp
// dotnet add package Azure.AI.Projects
// dotnet add package Azure.AI.Projects.Agents
// dotnet add package Azure.AI.Extensions.OpenAI
// dotnet add package Azure.Identity
using Azure.AI.Extensions.OpenAI;
using Azure.AI.Projects;
using Azure.Identity;

AIProjectClient projectClient = new(
    endpoint: new Uri("https://<resource>.services.ai.azure.com/api/projects/<project>"),
    tokenProvider: new DefaultAzureCredential());

ProjectsAgentVersion agent = await projectClient.AgentAdministrationClient.CreateAgentVersionAsync(
    agentName: "support-agent",
    options: new(new DeclarativeAgentDefinition("<deployment-name>")
    {
        Instructions = "Answer questions about our products. Say when you do not know.",
    }));

ProjectConversation conversation = await projectClient.ProjectOpenAIClient
    .GetProjectConversationsClient().CreateProjectConversationAsync();
ProjectResponsesClient responses = projectClient.ProjectOpenAIClient
    .GetProjectResponsesClientForAgent(agent.Name, conversation);

ResponseResult first = await responses.CreateResponseAsync("Which plans include SSO?");
Console.WriteLine(first.GetOutputText());
```

The .NET Responses types come from the OpenAI .NET library; some are marked experimental and need
`#pragma warning disable OPENAI001`. Do not install the preview `Azure.AI.Projects.OpenAI` package
next to `Azure.AI.Extensions.OpenAI` (duplicate types cause ambiguous references). The .NET API
reference currently documents `Azure.AI.Projects` 3.0.0 while the SDK overview table lists 2.0.0 as GA;
pin one version and check its samples, because type names moved between previews and GA.

### Do and don't

- ✅ One conversation per user session; map it to your user ID server-side.
- ✅ `require_approval="always"` (Python) or `AlwaysRequireApproval` (.NET) for MCP servers that can change data; approve in your own UX.
- ✅ Store MCP and OpenAPI credentials in project connections, not in code or instructions.
- ✅ Delete test conversations and agent versions you no longer need (`conversations.delete`, `agents.delete_version`).
- ✅ Treat tool arguments and outputs as untrusted; never return secrets from a function tool.
- ❌ Using `create_agent()`, threads and runs in new code — that is the classic API.
- ❌ Starting new orchestration on Foundry workflows (retired) or connected agents (not in the new API).
- ❌ Putting secrets in instructions, conversation items, container images or environment variables of hosted agents.
- ❌ Granting Foundry User to an app that only needs to call an agent.
- ❌ Assuming basic setup data lives forever: expired conversations return `404` after 60 days.

## Checklist

- [ ] Foundry resource and project (not hub-based); project endpoint `https://<resource>.services.ai.azure.com/api/projects/<project>`.
- [ ] Agent type chosen and justified (prompt, hosted or ephemeral).
- [ ] Current SDKs: Python `azure-ai-projects` 2.x; .NET `Azure.AI.Projects` with `Azure.AI.Extensions.OpenAI`; no preview `Azure.AI.Projects.OpenAI` alongside.
- [ ] Entra ID auth only; roles: Foundry User for builders, Foundry Agent Consumer for callers.
- [ ] Setup type decided; standard setup Cosmos DB has enough RU/s (at least 3,000 total; 1,000 per container).
- [ ] Conversation retention matches policy (TTL on `run-state-v1`, or copy to your store).
- [ ] Every tool has an owner, auth method, approval policy and data-flow review; `allowed_tools` restricted for MCP.
- [ ] Function tools are idempotent or confirmed before side effects; complete within 10 minutes.
- [ ] Guardrail assigned to the agent (agent guardrails are preview; without one the agent inherits its model deployment's guardrail); Prompt Shields for indirect attacks enabled (tool-response scanning is preview).
- [ ] Tracing to Application Insights enabled; evaluation dataset and thresholds exist before publishing.
- [ ] Private networking (if required): dedicated agent subnet, private endpoints and DNS zones for Foundry, Search, Cosmos DB and Storage.

## Sharp edges

- **Two SDK generations.** Samples with `AgentsClient`, `threads.create`, `runs.create_and_process` or `Azure.AI.Agents.Persistent` are classic. Hub-based projects need old SDKs and connection strings, which current SDKs do not support.
- **No automatic migration.** Existing classic agents, files, threads and vector stores are not migrated; the migration tool converts code, not state.
- **Switching storage strands data.** Moving a project to your own storage does not migrate agents created in Microsoft-managed storage.
- **Cosmos DB RU/s.** Too little throughput makes standard setup provisioning fail; budget 1,000 RU/s per container per project.
- **Run expiry.** Function call outputs must be submitted within 10 minutes of the run starting; return a status and poll for slow work.
- **Network injection is a create-time decision** for hosted agents; you cannot add it to an existing Foundry account. Avoid private endpoint addresses in `192.168.0.0/24` with hosted agents (overlaps an internal sandbox range).
- **Private Code Interpreter and File Search limits.** In a private BYO setup, Code Interpreter cannot upload or download files from the storage account (create a container via SDK and pass `container_id`), and File Search does not support Azure Blob Storage files.
- **Hosted agent sessions are billed while allocated**, including idle time before suspension; oversizing multiplies cost per concurrent session.
- **Region support varies** by model, tool (for example Grounding with Bing) and hosted agents; check the limits and regions page before committing.
- **Role names changed.** Foundry User, Foundry Owner, Foundry Account Owner and Foundry Project Manager were Azure AI User, Azure AI Owner, Azure AI Account Owner and Azure AI Project Manager (same role IDs).

## Related skills

- `azure-ai-apps` — overall generative AI architecture on Azure, RAG with Azure AI Search, baseline chat architecture.
- `foundry-models` — choosing and deploying the model an agent uses.
- `foundry-evaluation` — agent evaluators, datasets, red teaming, CI gates.
- `foundry-safety-guardrails` — agent guardrails and Prompt Shields.
- `foundry-observability` — tracing agents with OpenTelemetry and Application Insights.
- `azure-identity-security` — managed identities, Key Vault connections, Entra configuration.
- `azure-iac-bicep` — deploying Foundry resources, projects and capability settings as code.
- `claude-code-sdk`, `ai-ml-integration` — non-Foundry agent stacks and provider-neutral patterns.
- `ai-application-security` — prompt injection, tool authorization and output handling for agents.

## Sources

- [What is Microsoft Foundry?](https://learn.microsoft.com/azure/foundry/what-is-foundry) — naming, new vs classic, terminology changes.
- [Foundry Agent Service overview](https://learn.microsoft.com/azure/foundry/agents/overview) — agent types, tools, security, lifecycle.
- [Runtime components](https://learn.microsoft.com/azure/foundry/agents/concepts/runtime-components) — agents, conversations, items, responses, retention, Python and C# samples.
- [Prompt agent quickstart](https://learn.microsoft.com/azure/foundry/agents/quickstarts/prompt-agent) — `create_version`, `get_openai_client(agent_name=...)`.
- [Microsoft Foundry SDKs](https://learn.microsoft.com/azure/foundry/how-to/develop/sdk-overview) — packages, endpoints, credentials.
- [Azure AI Projects client library for .NET](https://learn.microsoft.com/dotnet/api/overview/azure/ai.projects-readme) — `AgentAdministrationClient`, `DeclarativeAgentDefinition`.
- [Tool catalog](https://learn.microsoft.com/azure/foundry/agents/concepts/tool-catalog) and [Toolbox overview](https://learn.microsoft.com/azure/foundry/agents/concepts/toolbox-overview) — supported tools.
- [MCP tool](https://learn.microsoft.com/azure/foundry/agents/how-to/tools/model-context-protocol) and [Function calling](https://learn.microsoft.com/azure/foundry/agents/how-to/tools/function-calling) — approvals, run expiry, security notes.
- [Set up your environment](https://learn.microsoft.com/azure/foundry/agents/environment-setup), [Use your own resources](https://learn.microsoft.com/azure/foundry/agents/how-to/use-your-own-resources), [Virtual networks](https://learn.microsoft.com/azure/foundry/agents/how-to/virtual-networks).
- [Role-based access control for Foundry](https://learn.microsoft.com/azure/foundry/concepts/rbac-foundry) — Foundry roles and least privilege.
- [Hosted agents](https://learn.microsoft.com/azure/foundry/agents/concepts/hosted-agents) — packaging, identity, protocols, scaling, billing.
- [Migrate to the new agent experience](https://learn.microsoft.com/azure/foundry/agents/how-to/migrate) — concept mapping, connected agents replacement.
- [Feature availability (GA and preview)](https://learn.microsoft.com/azure/foundry/concepts/general-availability) — workflows retirement, statuses.
- [Microsoft Agent Framework overview](https://learn.microsoft.com/agent-framework/overview/) — agents vs workflows, Foundry integration.
