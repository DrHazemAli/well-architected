---
name: request-pipeline-middleware
description: >-
  Designs and reviews HTTP request pipelines built from middleware, filters or interceptors:
  where exception handling, HTTPS, static files, routing, CORS, authentication, authorization,
  rate limiting, caching, compression and session belong, what short-circuits, and how to write a
  middleware that wraps the rest, with a deterministic checker that validates stage order by role
  against the ASP.NET Core reference order. Use when the user adds or reorders middleware
  (ASP.NET Core Use..., Express app.use, Laravel middleware, Go http.Handler wrappers, Spring
  filters), sees CORS errors only on authenticated calls, a 500 page with no error body,
  authorization that never runs, rate limits that ignore endpoint policies, or asks "what order
  should my middleware be in".
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "middleware, request pipeline, filters, interceptors, middleware order, cors, authentication, authorization, exception handling, rate limiting"
---

# Request Pipeline and Middleware

A request pipeline is a list of stages that each wrap the rest: a stage runs its code on the
way in, calls the next stage (or answers and stops), and runs again on the way out. The list order
is the design. A good pipeline puts the stage that turns exceptions into responses outside
everything else, establishes identity before checking permissions, selects the endpoint before
anything that needs to know which endpoint it is, and lets cheap stages reject requests before
expensive ones run. Each placement has a reason that can be written down and checked.

## When to use

- Adding, removing or moving a middleware, filter or interceptor.
- Reviewing a startup file (`Program.cs`, an Express `app.js`, a Laravel middleware stack, a Go
  handler chain) for order bugs.
- Debugging CORS failures on authenticated calls, missing error bodies, authorization that is
  skipped, or static files served without authentication.
- Writing a custom middleware that must wrap, short-circuit or pass errors correctly.

## When not to use

- What error responses look like (status codes, Problem Details): use `error-handling-design`.
- Who may do what (roles, policies, resource checks): use `authorization-design`.
- Retry, timeout and circuit-breaker policies for outbound calls: use `resilience-patterns`.
- Rate-limit budgets and overload: use `capacity-planning` and `resilience-patterns`.

## Core principles

1. **Order is request order; the response goes back in reverse.** Microsoft's middleware page:
   the order in `Program` "defines the order in which middleware are invoked on a request with the
   reverse order for the response". The first stage sees the request first and the response last.
2. **Exception handling is outermost.** The exception handler "catches exceptions thrown in the
   following middlewares"; anything before it is unprotected.
3. **Short-circuit early and cheaply.** Static files, CORS preflight, rate limits and
   authentication failures answer without running the rest. Put cheap rejections before
   expensive work, and know what each short-circuit skips.
4. **Identity, then permission.** Authentication establishes who the caller is; authorization
   decides what they may do. CORS comes before both, so preflight and error responses carry CORS
   headers.
5. **Select the endpoint before endpoint-aware stages.** Authorization policies, endpoint rate
   limits, output caching and request timeouts read the matched endpoint's metadata; they run
   after routing.
6. **A middleware does one thing.** It either passes the request on (`next`) or answers it, and it
   never swallows an exception it cannot handle. Cross-cutting work only; business rules belong in
   handlers.
7. **Write the order down by role.** Framework names differ; roles do not. A role-tagged list
   lets you check any framework's pipeline with `pipeline_order.py`.

## Workflow

1. **List the stages in request order** from the startup code, one per line, with a role from
   `python3 scripts/pipeline_order.py --roles`. Use `custom` for anything else. For rate limiting,
   say whether policies are per endpoint (`scope: endpoint`) or global.
2. **Model wrapping, not registration.** Where a framework registers its error handler last
   (Express four-argument middleware) or wraps the whole pipeline outside your list (a framework's
   global exception handler), list it first, because it is the outermost stage.
3. **Run the checker.** `python3 scripts/pipeline_order.py pipeline.yaml`. Fix every FAIL. Each
   WARN needs a fix or a reason (for example "static assets are public").
4. **Check what each short-circuit skips.** For every stage that can answer on its own (static
   files, CORS preflight, rate limiting, authentication challenge), confirm the stages it skips
   are not needed for that response (CORS headers on a 429, logging of rejected requests).
5. **Test the order, not only the stages.** One integration test per rule that matters: an
   exception from the endpoint returns your error format; a cross-origin call with a bad token
   still gets CORS headers; an endpoint with an authorization policy rejects anonymous calls.
6. **Rerun the checker** whenever the startup code changes; keep the YAML next to it.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Errors from any stage must become your error format | Exception handling first | It only catches exceptions from later stages |
| Browsers call the API cross-origin with credentials | CORS before authentication and authorization | Rejections and preflights still need CORS headers |
| Authorization uses per-endpoint policies or attributes | Routing before authorization | The policy belongs to the matched endpoint |
| Rate limits differ per endpoint | Rate limiting after routing (`scope: endpoint`) | It needs the endpoint's policy; a global limiter may run before routing |
| Some static files are private | Serve them from an authorized endpoint, not the static-files stage | Static files short-circuit before authentication |
| Responses are cached | Response caching after CORS; output caching after routing, CORS, authentication and authorization | Cached responses must carry CORS headers and respect access |
| A stage needs the user (audit, tenant) | After authentication | Identity is not known before it |
| A cross-cutting rule applies to a few endpoints only | An endpoint filter or route-group middleware | Global stages run for every request |

## Examples

### Wrapping order in a handler chain (Go)

```go
type middleware func(http.Handler) http.Handler

// chain applies middleware so that the first one listed is the outermost (runs first).
func chain(h http.Handler, mws ...middleware) http.Handler {
	for i := len(mws) - 1; i >= 0; i-- {
		h = mws[i](h)
	}
	return h
}

func recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				w.Header().Set("Content-Type", "application/problem+json")
				w.WriteHeader(http.StatusInternalServerError)
				fmt.Fprint(w, `{"title":"Internal Server Error","status":500}`)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// app := chain(endpoint, recoverer, authenticate)  // exception handling outermost
// A request without a token gets 401 from authenticate; a panic in the endpoint gets the 500 body.
```

### Request order in, reverse order out (TypeScript)

```typescript
type Ctx = { path: string; user?: string; log: string[] };
type Next = () => Promise<void>;
type Middleware = (ctx: Ctx, next: Next) => Promise<void>;

function compose(stack: Middleware[]): (ctx: Ctx) => Promise<void> {
  return (ctx) => {
    const run = (i: number): Promise<void> => (i < stack.length ? stack[i](ctx, () => run(i + 1)) : Promise.resolve());
    return run(0);
  };
}

const errors: Middleware = async (ctx, next) => {
  try { await next(); } catch (e) { ctx.log.push(`500 ${(e as Error).message}`); }
};
const authenticate: Middleware = async (ctx, next) => {
  ctx.user = "alice";
  ctx.log.push("authenticated");
  await next();
  ctx.log.push("auth: response on the way out");
};
const authorize: Middleware = async (ctx, next) => {
  if (!ctx.user) throw new Error("no identity");
  ctx.log.push("authorized");
  await next();
};
const endpoint: Middleware = async (ctx) => { ctx.log.push(`handled ${ctx.path}`); };

const ok: Ctx = { path: "/orders/1", log: [] };
await compose([errors, authenticate, authorize, endpoint])(ok);
console.log(ok.log.join(" | "));
// authenticated | authorized | handled /orders/1 | auth: response on the way out

const wrong: Ctx = { path: "/orders/1", log: [] };
await compose([errors, authorize, authenticate, endpoint])(wrong);
console.log(wrong.log.join(" | ")); // 500 no identity
```

Run it as an ES module: `node --experimental-strip-types pipeline.mts`.

### Checking a pipeline

```text
$ python3 scripts/pipeline_order.py assets/examples/pipeline-misordered.yaml
FAIL: orders-api: 9 stages, 10 fail, 2 warn
   1. UseHttpsRedirection          https-redirection
   2. UseRateLimiter               rate-limiting (endpoint)
   3. UseAuthentication            authentication
  ...
[FAIL] cors-before-authentication: 3.UseAuthentication, 6.UseCors: UseCors (cors) must come before UseAuthentication (authentication): ...
[FAIL] exception-first: 1.UseHttpsRedirection: UseHttpsRedirection (https-redirection) runs before UseExceptionHandler; exceptions it throws are not handled
[FAIL] routing-before-authorization: 4.UseAuthorization, 5.UseRouting: ...
[FAIL] routing-before-rate-limiting: 2.UseRateLimiter, 5.UseRouting: ...
[WARN] after-endpoint: 9.UseResponseCompression: UseResponseCompression is listed after MapControllers; ...
```

`assets/examples/pipeline-aspnetcore.yaml` is the fixed order and passes;
`assets/examples/pipeline-express.yaml` shows an Express app whose public static files are an
accepted warning.

## Patterns and anti-patterns

```text
✅ Do: exception handling as the first stage, returning your documented error format.
❌ Don't: add a logging or tenant middleware above it; its exceptions return the server's default page.

✅ Do: CORS before authentication, so a 401 to a browser still carries Access-Control-Allow-Origin.
❌ Don't: authenticate first; the browser reports a CORS error and hides the real 401.

✅ Do: routing, then authentication, then authorization, then endpoint-aware stages.
❌ Don't: authorize before routing when policies live on endpoints; there is no endpoint to read yet.

✅ Do: call next exactly once, or answer and return.
❌ Don't: write to the response and then call next; later stages write to a response already started.

✅ Do: keep middleware cross-cutting (errors, identity, limits, headers).
❌ Don't: put business rules in middleware; they become invisible to the handler that owns them.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `pipeline-order` | `python3 scripts/pipeline_order.py pipeline.yaml [--json]` | The listed stages follow the ordering rules for their roles (exception handling first, CORS before authentication and authorization, routing before endpoint-aware stages, session and localization placement) | That the YAML matches the real startup code or that each role is assigned correctly; framework-added stages you did not list; behaviour of custom stages |
| Integration tests | Requests through the real pipeline | The order produces the responses you expect (error format, CORS headers on 401/429, authorization enforced) | Paths you did not test |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input. `--roles` lists the roles and exits 0.

## Checklist

- [ ] The pipeline is listed in request order with a role per stage, next to the startup code.
- [ ] `pipeline_order.py` reports no FAIL; each WARN has a written reason.
- [ ] An exception thrown in a handler returns the documented error format (tested).
- [ ] A cross-origin request with a bad token gets a 401 with CORS headers (tested).
- [ ] Endpoints with authorization policies reject anonymous calls (tested).
- [ ] Every short-circuiting stage is listed, and what it skips is acceptable.
- [ ] Custom middleware calls next once or answers, never both.

## Sharp edges

- **Registered last, runs outermost** — Express error-handling middleware (four arguments) is
  defined after other `app.use()` and route calls yet handles their errors. List it first in the
  YAML; the file models wrapping, not registration order.
- **Framework-added stages** — ASP.NET Core can add routing and authentication itself when you do
  not call them; ASP.NET Core Identity calls authentication internally. List what actually runs.
- **Errors that never throw** — callback-style errors in Express must be passed to `next(err)`;
  an unreturned promise is invisible to Express. Symptom: hung requests. Fix: `async` handlers or
  `.catch(next)`.
- **Short-circuit responses skip later headers** — a 429 from a rate limiter placed before CORS
  has no CORS headers; the browser shows a CORS error instead of "too many requests".
- **Static files and authorization** — files served by the static-files stage are public. Private
  downloads go through an endpoint that authorizes.
- **Response already started** — after the body starts streaming, a later stage cannot change the
  status code or headers; exception handlers then cannot produce an error body.

## Related skills

- `error-handling-design` — the error format the exception stage returns.
- `authorization-design` — policies the authorization stage evaluates.
- `resilience-patterns` — timeouts and load shedding around handlers.
- `observability-engineering` — tracing and logging stages, and where they go.
- `security-practices` — HTTPS, HSTS and header hardening (original skill).

## Reference files

| File | Read it when |
|---|---|
| [references/framework-mapping.md](references/framework-mapping.md) | You map a framework's pipeline (ASP.NET Core, Express, Laravel, Go, Spring) to roles |
| [assets/examples/pipeline-aspnetcore.yaml](assets/examples/pipeline-aspnetcore.yaml) | You write a pipeline file for the checker |

## Sources

- [Microsoft, ASP.NET Core Middleware](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/middleware) — request order and reverse response order; exception handler catches exceptions from following middleware; CORS before authentication and authorization and before response caching; rate limiting after routing for endpoint policies; output caching, antiforgery, request timeouts, session and localization placement; static files short-circuit.
- [Express, Error handling](https://expressjs.com/en/guide/error-handling/) — four-argument error-handling middleware defined last, after other `app.use()` and route calls; promise rejections call `next` automatically; callback errors must be passed to `next()`.
