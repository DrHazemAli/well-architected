# Mapping a framework's pipeline to roles

`scripts/pipeline_order.py` checks roles, not framework names. Write each stage under the role it
plays, in the order it runs on the request. When unsure, ask "what does this stage do to a
request, and what must already be known when it runs?".

## Common stages by framework

| Role | ASP.NET Core | Express | Laravel | Go `net/http` |
|---|---|---|---|---|
| exception-handling | `UseExceptionHandler`, `UseDeveloperExceptionPage` | four-argument `(err, req, res, next)` middleware (defined last, list it first) | the framework's exception handler (wraps the whole pipeline, list it first) | a recover wrapper around the mux |
| https-redirection / hsts | `UseHttpsRedirection`, `UseHsts` | usually the proxy or a small redirect middleware | usually the web server or proxy | a redirect wrapper or the proxy |
| static-files | `UseStaticFiles`, `MapStaticAssets` | `express.static(...)` | the web server serves `public/` before PHP runs | `http.FileServer` |
| routing | `UseRouting` | the `Router` / `app.get(...)` matching | route matching (route middleware runs after it) | `http.ServeMux` |
| cors | `UseCors` | `cors()` package | `HandleCors` middleware | a CORS wrapper |
| authentication | `UseAuthentication` | passport or a token-verifying middleware | `auth` middleware | a wrapper that sets the user in `context.Context` |
| authorization | `UseAuthorization` (+ endpoint policies) | a per-route check | `can:` middleware, policies | a per-handler check |
| rate-limiting | `UseRateLimiter` (`scope: endpoint` when policies are on endpoints) | a rate-limit middleware | `throttle` middleware | a limiter wrapper |
| session | `UseSession` | a session middleware | `StartSession` (in the `web` group) | a session wrapper |
| endpoint | `MapControllers`, `MapGet`, ... | route handlers | controllers / route closures | the handler |

## Global versus route-level stages

Most frameworks have two places for middleware:

- **Global** stages run for every request, before routing has chosen an endpoint (ASP.NET Core
  stages placed before `UseRouting`, Express `app.use` before the router, Laravel global
  middleware, Go wrappers around the whole mux).
- **Route-level** stages run after routing, only for matched routes (ASP.NET Core stages after
  `UseRouting` and endpoint filters, Express middleware passed to a route, Laravel route and
  group middleware, Go wrappers around one handler).

A stage that needs the matched endpoint (its authorization policy, its rate-limit policy, its
cache settings) must be route-level or after routing. A stage that must protect everything
(exception handling, global rate limits, HTTPS) is global.

## Writing the YAML

```yaml
name: storefront-web
pipeline:                      # request order; the response passes back in reverse
  - name: errorHandler         # outermost, even if the framework registers it last
    role: exception-handling
  - name: router-level throttle
    role: rate-limiting
    scope: endpoint            # endpoint | global
  - name: everything else
    role: custom               # no ordering rule except "after exception handling"
```

Stages the framework adds by itself (ASP.NET Core adds routing and authentication when you do not
call them and endpoints or authentication schemes exist) belong in the list at the place they run.

## Testing the order

One test per rule that matters, through the real pipeline:

| Rule | Test |
|---|---|
| exception handling first | an endpoint that throws returns your error format (status, media type, body) |
| CORS before authentication | a cross-origin request with an invalid token returns 401 with `Access-Control-Allow-Origin` |
| routing before authorization | an endpoint with a policy rejects anonymous calls; a public endpoint accepts them |
| rate limiting placement | the limit for one endpoint does not throttle another |
| static files | a private file is not reachable through the static-files path |
