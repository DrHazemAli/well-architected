---
name: service-communication
description: >-
  Designs how services talk to each other: synchronous request/response versus asynchronous
  messaging, REST/HTTP versus gRPC, parallel versus sequential calls, timeouts and deadline
  propagation, contracts (OpenAPI, .proto) and their compatibility, fan-out and call depth, and
  avoiding synchronous cycles, with a deterministic checker that computes critical-path latency,
  composite availability, depth and fan-out of a call graph and fails on budget breaches or
  cycles. Use when the user asks whether to call a service or publish an event, REST or gRPC,
  how long a call chain may be, why a page is slow or fails when one service is down, about
  latency or availability budgets across services, "chatty" microservices, fan-out, or circular
  dependencies between services.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "microservices, service communication, synchronous, asynchronous, rest, grpc, latency budget, availability, call graph, fan-out, timeouts, contracts"
---

# Service Communication

Every synchronous call adds its latency to the caller's and multiplies the caller's availability
by its own. A request that walks ten services in sequence, each 99.9% available, is only about
99% available if their failures are independent (0.999^10 ≈ 0.990), and its worst-case
latency is the sum of theirs. Good service communication
keeps synchronous paths short and parallel, puts everything that does not need an immediate
answer on a queue or a topic, bounds every call with a timeout that fits the caller's budget,
and defines each interface by a versioned contract. The budget is arithmetic, so compute it.

## When to use

- Deciding whether a service should call another, publish an event, or keep a local copy.
- Choosing REST/HTTP, gRPC or messaging for an interface.
- Setting latency and availability budgets for a user-facing request across services.
- Reviewing a call graph for depth, fan-out, sequential calls that could be parallel, and cycles.
- Explaining why one slow or failing service degrades many pages.

## When not to use

- Retry, circuit-breaker and bulkhead settings on a call: use `resilience-patterns`.
- Event design and schema compatibility: use `event-driven-architecture`.
- Delivery guarantees for messages (outbox, inbox, sagas): use `reliable-messaging`.
- Resource-oriented API design, status codes and pagination: use `api-design`.
- Splitting a system into services in the first place: use `architecture-patterns` or
  `strategic-ddd`.

## Core principles

1. **Prefer asynchronous when the caller does not need the answer now.** Messaging decouples
   availability (the consumer can be down) and keeps the caller fast; synchronous calls require
   the callee to be up and add its latency.
2. **Keep synchronous chains short.** Latency adds along a chain and availability multiplies.
   Two or three synchronous hops below the edge is a reasonable default limit; longer chains need
   a written reason.
3. **Call in parallel what does not depend on each other.** A stage of independent calls costs
   the slowest call, not the sum.
4. **Every call has a timeout that fits the budget.** The caller's remaining budget bounds each
   call. Propagate deadlines (gRPC deadlines, `context` in Go, `AbortSignal` in JavaScript,
   cancellation tokens in .NET) so callees stop when nobody waits.
5. **Separate required from optional dependencies.** An optional dependency has a short timeout
   and a fallback (cached, default or omitted data), so it cannot fail the request; only required
   dependencies count against availability.
6. **No synchronous cycles.** If A calls B and B calls A (directly or through others), latency is
   unbounded and a slowdown in one stalls both. Break cycles with events, local read models or by
   merging the services.
7. **Contracts first, versioned and checked.** OpenAPI for HTTP, `.proto` for gRPC, schemas for
   messages. Additive changes only within a version; breaking changes get a new version run side
   by side.
8. **Limit fan-out.** A service that calls many others synchronously is as available as the
   product of all of them and is often a sign of a missing read model or aggregation.

## Workflow

1. **Draw the call graph** for each user-facing operation: services, synchronous calls in order,
   which calls are independent, which are optional, which could be asynchronous.
2. **Write it down** in the format of `assets/examples/graph-within-budget.yaml`: each service's
   own p99 latency and availability, its calls in stages, timeouts, and the entry points with
   their latency budget and availability target.
3. **Run the checker.** `python3 scripts/call_graph_budget.py graph.yaml`. Fix every FAIL; each WARN
   needs a fix or a written reason.
4. **Reduce the path** in this order: make independent calls parallel, move work that need not be
   synchronous to messaging, mark dependencies with fallbacks optional, replace repeated lookups
   with a local read model fed by events, then merge services that always change together.
5. **Set timeouts from the budget**: each call's timeout at least the callee's critical path
   (or a deliberate cap with a fallback), and the sum along the path within the entry point's
   budget. Then tune retries with `resilience-patterns`.
6. **Pick the protocol per interface** (decision guide below) and publish its contract.
7. **Verify** in CI with the checker, and in production with distributed tracing: compare the
   measured critical path with the computed one.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The caller needs the result to answer its own request | Synchronous call with a timeout | The answer is part of the response |
| The caller only needs to know the work will happen | Command on a queue | The callee can be down or slow without failing the caller |
| Several services must react to a fact | Publish an event | Producers do not know or wait for consumers |
| The same data is read on every request from another service | Local read model fed by events, or a cache | Removes a synchronous hop and its availability cost |
| Internal service-to-service calls, polyglot, low latency, streaming | gRPC with deadlines | Strict `.proto` contract, HTTP/2, binary Protobuf, code generation |
| Browsers, partners, public APIs, human-debuggable traffic | HTTP/JSON with OpenAPI | Universal client support; gRPC needs gRPC-Web or transcoding in browsers |
| Two services call each other synchronously | Replace one direction with events | Synchronous cycles have no bounded latency |
| A dependency is nice to have | Optional call: short timeout plus fallback | Its failure must not fail the page |

## Examples

### Checking a call graph

```text
$ python3 scripts/call_graph_budget.py assets/examples/graph-over-budget.yaml
FAIL: checkout: 4 fail, 2 warn
POST /checkout: critical path 645 ms (budget 500 ms), availability 98.4502% (target 99.5000%), depth 3, 11 services reached
  critical path: gateway 5 + checkout-api 20 + customer 40 + cart 30 + pricing (capped at timeout 100) + tax 50 + fraud 120 + risk-model 90 + payments 150 + ledger 40
largest fan-out: checkout-api calls 6 service(s) synchronously
[FAIL] availability: POST /checkout: composite availability 98.4502% is below the 99.5000% target (11 required services multiply)
[FAIL] depth: POST /checkout: 3 synchronous hops (limit 2)
[FAIL] fan-out: checkout-api: 6 distinct synchronous callees (limit 4)
[FAIL] latency: POST /checkout: critical path 645 ms exceeds the 500 ms budget
[WARN] no-timeout: payments -> ledger: required synchronous call without timeout_ms
[WARN] timeout: checkout-api -> pricing: timeout 100 ms is below pricing's critical path 130 ms; slow requests will time out
```

The fixed shape is `assets/examples/graph-within-budget.yaml`: independent reads in one parallel
stage (110 ms instead of the sum), recommendations optional with a fallback, analytics
asynchronous, composite availability 99.79% from five required services.

### Parallel calls under one deadline (Go)

```go
func productPage(parent context.Context) ([]string, error) {
	ctx, cancel := context.WithTimeout(parent, 80*time.Millisecond) // budget for this stage
	defer cancel()

	took := map[string]time.Duration{"catalog": 20 * time.Millisecond, "pricing": 30 * time.Millisecond, "inventory": 200 * time.Millisecond}
	names := []string{"catalog", "inventory", "pricing"}
	results := make([]string, len(names))
	errs := make([]error, len(names))
	var wg sync.WaitGroup
	for i, n := range names {
		wg.Add(1)
		go func(i int, n string) {
			defer wg.Done()
			results[i], errs[i] = call(ctx, n, took[n]) // simulated call that honours ctx.Done()
		}(i, n)
	}
	wg.Wait()
	return results, errors.Join(errs...)
}
```

With a slow `inventory`, the stage returns after 80 ms with `context deadline exceeded` for that
call and results for the others; the deadline also reaches any call `inventory` makes with `ctx`.

### Required and optional calls in parallel (TypeScript)

```typescript
export async function productView(parent: AbortSignal) {
  // Required call: its own timeout, and it fails the request if it fails.
  const product = getProduct(AbortSignal.any([parent, AbortSignal.timeout(150)]));
  // Optional call: shorter timeout and a fallback, so it never fails the page.
  const recs = getRecommendations(AbortSignal.any([parent, AbortSignal.timeout(60)])).catch(() => [] as string[]);
  const [p, r] = await Promise.all([product, recs]); // both run in parallel
  return { ...p, recommendations: r };
}
```

## Patterns and anti-patterns

```text
✅ Do: run independent calls in one parallel stage under a shared deadline.
❌ Don't: await customer, then cart, then pricing when none needs the other's result.

✅ Do: publish OrderPlaced and let shipping, e-mail and analytics react.
❌ Don't: make checkout call shipping, e-mail and analytics synchronously before answering.

✅ Do: keep a local read model of product names fed by ProductChanged events.
❌ Don't: call the catalog service for every line of every order you display.

✅ Do: mark dependencies with fallbacks optional and give them short timeouts.
❌ Don't: let a recommendations outage return HTTP 500 for the product page.

✅ Do: break A <-> B synchronous cycles with an event in one direction.
❌ Don't: rely on timeouts to end mutual waiting between two services.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `call-graph-budget` | `python3 scripts/call_graph_budget.py GRAPH.yaml [--json]` | Per entry point: critical-path latency as the sum of p99s along sequential stages and the maximum within parallel stages (capped by timeouts), composite availability of required synchronous dependencies, depth; fan-out per service; synchronous cycles; timeouts below the callee's path; against declared budgets | Real tail latency (adding p99s is a conservative upper bound, not the p99 of the sum); correlated failures (it assumes independence); retries, queueing and cold starts; that the file matches the deployed calls (check against traces) |

Exit codes: 0 no FAIL finding, 1 at least one FAIL, 2 invalid input. Keep one graph file per
critical user journey and run the checker in CI when calls change.

## Checklist

- [ ] Each critical user journey has a call-graph file and `call_graph_budget.py` passes for it.
- [ ] No synchronous cycles between services.
- [ ] Independent calls run in parallel; sequential stages are justified by data dependencies.
- [ ] Every required synchronous call has a timeout, and deadlines propagate downstream.
- [ ] Optional dependencies have fallbacks and shorter timeouts.
- [ ] Work that does not need an immediate answer goes through a queue or a topic.
- [ ] Every interface has a published, versioned contract (OpenAPI, `.proto` or message schema).

## Sharp edges

- **Summed p99s mislead both ways** — symptom: measured p99 differs from the computed path. Cause:
  the p99 of a sum is not the sum of p99s, and parallel stages take the slowest of several
  samples. Fix: use the computed number as a budget bound and confirm with tracing.
- **Hidden synchronous calls** — symptom: latency higher than the graph says. Cause: SDKs,
  sidecars, authorization or feature-flag lookups on the path. Fix: add them to the graph.
- **Optional in name only** — symptom: the page fails when "optional" recommendations are down.
  Cause: no fallback, or a timeout longer than the page's budget. Fix: test the fallback by
  injecting the failure (`resilience-testing`).
- **Request/response over a queue** — symptom: queue-based calls that still block the caller.
  Cause: waiting on a reply queue turns messaging back into a synchronous dependency. Fix: return
  early (202 with a status resource) or call synchronously and admit it.
- **Shared dependency counted once** — symptom: availability looks better than reality. Cause: the
  checker counts each service once and assumes independent failures; services sharing a database
  or zone fail together. Fix: model the shared component as its own service in the graph.

## Related skills

- `resilience-patterns` — timeouts, retries, circuit breakers and bulkheads on each call.
- `event-driven-architecture` — events, topics and schema compatibility.
- `reliable-messaging` — outbox, inbox and sagas for asynchronous flows.
- `consistency-models` — what each synchronous or asynchronous path promises.
- `api-design` — HTTP API design and contracts.
- `api-evolution` — versioning and deprecating interfaces.

## Reference files

| File | Read it when |
|---|---|
| [references/protocols-and-contracts.md](references/protocols-and-contracts.md) | You choose a protocol, set timeouts from a budget, or define contract rules |
| [assets/examples/graph-within-budget.yaml](assets/examples/graph-within-budget.yaml) | You write a call-graph file for the checker |

## Sources

- [Microsoft, Design interservice communication for microservices](https://learn.microsoft.com/en-us/azure/architecture/microservices/design/interservice-communication) — synchronous versus asynchronous trade-offs, latency of chained synchronous calls, retries only for idempotent operations, circuit breakers, service versioning.
- [Microsoft, Compare gRPC services with HTTP APIs](https://learn.microsoft.com/en-us/aspnet/core/grpc/comparison) — required `.proto` contract, HTTP/2, Protobuf payloads, streaming, no direct browser support without gRPC-Web, deadlines sent to the server.
- [gRPC, Deadlines](https://grpc.io/docs/guides/deadlines/) — gRPC sets no deadline by default, deadline propagation from incoming to outgoing calls, `DEADLINE_EXCEEDED`.
- [Microsoft, Architecture strategies for defining reliability targets](https://learn.microsoft.com/azure/well-architected/reliability/metrics) — composite SLOs as the product of contributing components.
