# Agent and tool permission design

How to decide what an agent may do, and how to enforce it outside the model.

## 1. Consequence levels

The practice levels from Hazem Ali's principles collection set controls by consequence
and reversibility, never by model confidence.

| Level | What the AI output does | Required controls |
|-------|------------------------|-------------------|
| Advisory | Informs a person; no direct side effect | Input/output identity, source citations, model and prompt version |
| Assisted | Proposes a bounded operation for confirmation | Advisory controls plus exact diff, target, policy decision, approver |
| Delegated | Executes reversible, low-impact actions | Capability scope, idempotency, limits, trace, rollback, kill switch |
| Consequential | Can affect money, access, safety, production or regulated data | Independent verifier, human or deterministic admission, immutable audit, tested containment, named owner |

Assign a level to every tool and every action type. A tool that can be used for both
reads and writes gets the higher level, or is split into two tools.

## 2. Tool design rules

Grounded in OWASP LLM06 Excessive Agency:

1. **Minimize tools.** Offer only the tools the task needs.
2. **Minimize functions inside a tool.** A tool that reads mail should not also send it.
3. **No open-ended tools** (shell, arbitrary SQL, arbitrary URL fetch) where a narrow
   tool will do.
4. **Minimize downstream permissions** (for example a read-only database identity).
5. **Run in the user's context** with the user's identity and least privilege.
6. **Require approval** for high-impact actions.
7. **Complete mediation**: the downstream system enforces authorization; it does not
   trust the agent's decision.

Add budgets per task: tool calls, loop iterations, tokens, wall-clock time and cost
(OWASP LLM10).

## 3. Capability-scoped authorization

Hazem Ali's principle: *authorization must be granted to a precise capability over a
precise object for a precise time window; any broader grant becomes ambient authority.*

- Issue short-lived tokens scoped to one operation type and, where the platform allows,
  one object or resource.
- Bind the token to its audience (the service that will receive it).
- Elevate scopes step by step when a privileged operation is first attempted, rather
  than requesting everything up front.

## 4. MCP-specific rules

From the MCP security best practices:

- **No token passthrough.** An MCP server must not accept tokens that were not issued
  for it, and must not forward a client's token to downstream APIs.
- **Scope minimization.** Start with a minimal scope set; challenge for more scope when a
  privileged operation is attempted; avoid wildcard or omnibus scopes; log elevation
  events.
- **State handles are not authentication.** Bind handles server-side to the
  authenticated user and generate them with a secure random generator.
- **SSRF.** Clients that fetch URLs supplied by servers should require HTTPS, block
  private, loopback and link-local ranges, validate redirect targets, and consider an
  egress proxy. Avoid hand-written IP parsers, which miss encoding tricks.
- **Local servers.** Show the exact command before running a new local server, require
  explicit consent, and sandbox it with minimal privileges.
- **Confused deputy.** MCP proxy servers that use a static client ID with a third-party
  authorization server must obtain per-client consent before forwarding.

## 5. Approval flow for consequential actions

1. The model proposes an action as structured data.
2. The gateway validates it and resolves the exact target (canonical identifier).
3. The user sees the target, the change, the amount or scope, and the reason.
4. On approval, the gateway issues a single-use capability bound to that action and an
   idempotency key.
5. The downstream service checks the capability and the user's own authorization, then
   executes once.
6. The audit record links proposal, decision, approver, capability and outcome.

## 6. Idempotent consequential tool (C#, ASP.NET Core minimal API, .NET 10)

```csharp
using System.Collections.Concurrent;
using System.Security.Claims;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAuthentication().AddJwtBearer();
builder.Services.AddAuthorization(o =>
    o.AddPolicy("refunds.write", p => p.RequireClaim("scp", "refunds.write")));
builder.Services.AddSingleton<IRefundStore, InMemoryRefundStore>();
var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

app.MapPost("/refunds", async (RefundRequest request, ClaimsPrincipal user, IRefundStore store, CancellationToken ct) =>
{
    var userId = user.FindFirstValue(ClaimTypes.NameIdentifier);
    if (userId is null) return Results.Unauthorized();

    // Object-level check in the downstream service, not in the agent.
    if (!await store.UserOwnsInvoiceAsync(userId, request.InvoiceId, ct)) return Results.Forbid();

    var result = await store.RefundOnceAsync(request.IdempotencyKey, request.InvoiceId, request.Amount, ct);
    return Results.Ok(result);
}).RequireAuthorization("refunds.write");

app.Run();

public sealed record RefundRequest(string InvoiceId, decimal Amount, string IdempotencyKey);
public sealed record RefundResult(string RefundId, bool Replayed);

public interface IRefundStore
{
    Task<bool> UserOwnsInvoiceAsync(string userId, string invoiceId, CancellationToken ct);
    Task<RefundResult> RefundOnceAsync(string idempotencyKey, string invoiceId, decimal amount, CancellationToken ct);
}

// Demo only: use a database with a unique constraint on the idempotency key in production.
public sealed class InMemoryRefundStore : IRefundStore
{
    private readonly ConcurrentDictionary<string, string> _refunds = new();

    public Task<bool> UserOwnsInvoiceAsync(string userId, string invoiceId, CancellationToken ct) =>
        Task.FromResult(true);

    public Task<RefundResult> RefundOnceAsync(string idempotencyKey, string invoiceId, decimal amount, CancellationToken ct)
    {
        var created = false;
        var refundId = _refunds.GetOrAdd(idempotencyKey, _ => { created = true; return Guid.NewGuid().ToString("N"); });
        return Task.FromResult(new RefundResult(refundId, Replayed: !created));
    }
}
```

The `AddJwtBearer` call needs the `Microsoft.AspNetCore.Authentication.JwtBearer`
package and authority/audience configuration. The scope claim name depends on the
identity provider; adjust `scp` accordingly.

## 7. Permission-aware retrieval before promotion (Python)

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    tenant_id: str
    allowed_groups: frozenset[str]
    source: str
    revision: str
    text: str


@dataclass(frozen=True)
class Caller:
    user_id: str
    tenant_id: str
    groups: frozenset[str]


def promote(candidates: list[Chunk], caller: Caller, max_chunks: int = 8) -> list[Chunk]:
    """Retrieval returns candidates; only chunks the caller may read are promoted to context."""
    promoted = [
        c for c in candidates
        if c.tenant_id == caller.tenant_id and c.allowed_groups & caller.groups
    ]
    return promoted[:max_chunks]


def provenance(promoted: list[Chunk]) -> list[dict[str, str]]:
    """Record what shaped the answer, without copying the content into the audit log."""
    return [{"chunk_id": c.chunk_id, "source": c.source, "revision": c.revision} for c in promoted]
```

Apply the same filter inside the search query as well (security filters on the index),
so unauthorized chunks are never returned; the in-process check is defence in depth.

## Sources

- https://genai.owasp.org/llmrisk/llm062025-excessive-agency/
- https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/
- https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/
- https://modelcontextprotocol.io/specification/draft/basic/security_best_practices
- https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/README.md (practice levels)
- https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/03-capability-scoped-authorization.md
- https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core
