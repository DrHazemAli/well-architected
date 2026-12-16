---
name: server-side-rendering
description: >-
  Designs and checks server-side rendering across React, Next.js and React Router: rendering
  modes (CSR, SSR, streaming, SSG, PPR), server/client and Server Component boundaries, Suspense
  and static shells, streaming HTTP status constraints, hydration determinism, data loading and
  caching/CDN edges, Core Web Vitals budgets and SSR security (server-only data, Server Actions
  authorization, CSP nonces and Trusted Types), with a deterministic route-contract checker. Use
  when the user asks about SSR, streaming SSR, hydration mismatches, Server Components, use client
  boundaries, PPR, Cache Components or SSR security.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "server-side rendering, ssr, streaming ssr, hydration mismatch, react server components, rsc payload, use client boundary, nextjs cache components, ppr, ssr security, csp nonce, react router ssr"
---

# Server-Side Rendering

SSR is a set of per-route trade-offs, not a framework checkbox. Rendering mode, streaming and
Suspense boundaries, hydration determinism, cache scope, data loading, Core Web Vitals and security
are coupled: a public cached page that serializes server data into client props is a data leak; a
nonce-based CSP that needs per-request HTML conflicts with a static shell; a streamed 200 response
cannot later become a 404. This skill defines and checks the route contract. It does not replace
HTTP cache/TTL math (`caching-strategies`), payload budget tools (`http-payload-optimization`),
authorization design or browser/runtime tests.

## When to use

- Choosing per-route rendering: CSR, SSR, streaming SSR, SSG or PPR/Cache Components.
- Designing Server/Client Component and RSC module boundaries, serializable props and data loading.
- Diagnosing hydration mismatches, `useId` prefix problems, layout shift or slow LCP/INP.
- Designing streaming HTTP status, Suspense fallback and static-shell behavior.
- Setting cache scope, `Vary`, `Set-Cookie`, CDN/edge and stale-while-revalidate rules for routes.
- Auditing SSR security: server-only data in client props, Server Action direct-POST auth,
  DOM XSS, CSP nonces, Trusted Types and unsafe CSP fallbacks.
- Writing route acceptance criteria and deterministic contract checks before implementation.

## When not to use

- Pure client-side SPA with no server HTML or RSC: use `frontend` and framework docs.
- HTTP cache policy/TTL/stampede math only: use `caching-strategies`.
- Byte/request payload budget tooling only: use `http-payload-optimization`.
- General authorization model (RBAC/ABAC/object-level): use `authorization-design`.
- XSS/injection scanning, secret scanning or project leak scans: use `injection-defense`,
  `secret-scan` and `internal-leak-scan`.
- General frontend/React basics: use `frontend` (covers components, hooks and basic Next.js).
- Backend API contracts or SSR-unrelated database work: use `api-design`, `backend`,
  `data-access-patterns`.

## Core principles

1. **Render per route, not per app.** A marketing page, account page, checkout and dashboard may
   use different modes. Record mode, cache scope, auth, streaming and budgets per route.
2. **Server/client boundaries are security boundaries.** Client Components run in the browser; Next.js
   also prerenders them on the server, so secrets cannot leak through client props. Pass the
   minimum serializable data; keep database/secret access in server-only modules/DAL.
3. **Streaming commits the response.** Once bytes are flushed, HTTP status and critical headers
   cannot change. Decide redirects, `notFound`/4xx and auth before the shell flushes; choose shell
   readiness deliberately. `Suspense` fallbacks trade earlier paint for layout shift and LCP risk.
4. **Hydration must be deterministic.** Server and client first render must match. `Date.now()`,
   `Math.random()`, locale/timezone formatting, `typeof window`, `localStorage` and `navigator`
   branches need a safe pattern (server snapshot, effect/browser boundary, intentional suppression
   only where safe, or matched `identifierPrefix` for `useId`).
5. **Cache scope must match audience.** Public/shared caches cannot serve per-user/auth responses;
   `Set-Cookie` does not by itself prevent shared caching. State `Cache-Control`, `Vary`
   dimensions (`Accept-Language`, tenant/cookie), freshness and stale windows explicitly.
6. **Server Actions are public endpoints.** Treat every Server Action as a direct POST target:
   authenticate, authorize object/tenant access and validate input inside the action; do not rely
   only on UI hiding or middleware. Keep side effects out of render.
7. **CSP is defense in depth, not XSS eradication.** Prefer nonce/hash/strict-dynamic policies over
   `'unsafe-inline'`/`'unsafe-eval'`; per-request nonces need dynamic rendering and can conflict with
   PPR/static shells. Validate framework-specific nonce support; consider Trusted Types for DOM sinks.
8. **Performance budgets are route-level.** Declare LCP/INP/CLS and HTML/JS byte budgets; measure
   field and lab data. SSR does not automatically improve LCP/INP; hydration cost, serialized
   payload, waterfall data fetches and Suspense placement can make it worse.
9. **Static checks need runtime proof.** A route manifest cannot prove actual HTML, headers,
   streaming timing, hydration warnings, authorization or Core Web Vitals. Test them in a browser,
   HTTP capture and load test.
10. **Cross-link owners, do not duplicate.** Use `caching-strategies` for RFC 9111/5861 TTL/header
    math, `http-payload-optimization` for byte tools, `performance-engineering` for measurement
    statistics, `security-practices`/`injection-defense` for general secure coding and scanning.

## Workflow

1. **Inventory routes and audiences.** List path, auth/tenant/per-user status, localization,
   freshness needs, SEO/streaming needs and target rendering mode.
2. **Choose rendering and shell.** Decide CSR/SSR/streaming/SSG/PPR. For streaming/PPR, place
   Suspense boundaries around non-critical slow content; keep LCP candidate out of late Suspense
   where possible and provide intentional fallbacks.
3. **Design server/client boundaries.** Split Server and Client Components; keep secrets and raw
   records on the server; serialize only what the client needs; define loaders/DAL and data
   waterfalls; avoid passing unfiltered database rows.
4. **Design streaming status and errors.** Resolve auth/redirect/notFound/4xx before flushing;
   define shell error behavior, fallback/CLS strategy and whether the edge/proxy/compression
   buffers the stream.
5. **Design caching and CDN behavior.** Choose scope (public/private/no-store), `Cache-Control`,
   `s-maxage`, `stale-while-revalidate`, `Vary`, `Set-Cookie` behavior and invalidation. Check
   cache key dimensions for locale/tenant/cookie; never cache personalized HTML publicly.
6. **Secure props, actions and CSP.** Audit client props; require authn+authz+input validation in
   every Server Action; configure CSP (prefer nonce/hash for dynamic routes; avoid unsafe-inline),
   nonce propagation, dynamic rendering constraints and Trusted Types where appropriate; keep
   server-only modules protected; interrupt/scan client bundle.
7. **Set budgets.** Put LCP/INP/CLS and byte budgets on each route; measure lab and field. Test
   hydration warnings, streaming chunk behavior, cache headers and auth in browser/HTTP tests.
8. **Write and check the contract.** Encode route decisions in `SSR.yaml` and run
   `scripts/ssr_contract.py`; fix findings before implementation and use `--strict` in review once
   warnings are resolved.
9. **Prove at runtime.** Use browser tests for hydration and navigation, `curl`/header captures
   for status/cache/CSP, throttled mobile tests/Lighthouse/WebPageTest for Core Web Vitals, and
   authorization tests for direct Server Action POST requests.

## Decision guide

| Situation | Recommended approach | Why |
|---|---|---|
| Public marketing/content page | SSG/ISR or PPR with shared CDN cache | Cheap, cacheable, fast TTFB; keep `Vary` correct |
| Authenticated account/dashboard | SSR or streaming SSR with `private`/`no-store` | Prevents cross-user cache leaks; auth before shell |
| Slow personalized section on page | Stream with Suspense after static shell | Early useful paint; watch LCP/CLS/fallback |
| PPR/static shell + per-request CSP nonce | Recheck framework support; avoid nonce or use compatible strategy | Nonce is per-request HTML; static shell/PPR constraints |
| Form mutation from UI | Server Action or Route Handler with authn/authz/validation | Actions are direct POST endpoints; UI checks are not security |
| Browser-only API (`window`, `localStorage`) | Effect/browser-only boundary or server snapshot | Prevents hydration mismatch and SSR crashes |
| Current time/random/locale in render | Server-provided fixed value or deterministic snapshot | Server/client output must match during hydration |
| Tenant/localized public cache | Add tenant/Cookie and `Accept-Language` to `Vary`/cache key | Prevents cache poisoning and wrong-language responses |
| Hydration warning in third-party markup | `suppressHydrationWarning` only around the narrow node, plus correct client rendering | It suppresses only one level; not a general fix |
| `stale-while-revalidate` wanted | Give response a positive freshness lifetime first | RFC 5861 stale window is relative to freshness |
| Streaming blocked in production | Check proxy buffering, compression flush, CDN/crawler behavior, Safari/HTTP clients | Streaming benefits disappear if a layer buffers chunks |

## Examples

Route contract manifest:

```yaml
schema_version: 1
app: shop-web
budgets: {lcp_ms: 2500, inp_ms: 200, cls: 0.1, html_bytes: 200000, js_bytes: 250000}
routes:
  - path: /account
    rendering: streaming-ssr
    framework: next-app
    cache_components: false
    shell: {status_checks_before_stream: true, redirect_after_stream: false, not_found_after_stream: false}
    suspense:
      - {id: orders, fallback: "Loading orders", null_intentional: false, lcp_inside: false}
    hydration:
      nondeterministic: []
      mitigation: none
      identifier_prefix: false
      identifier_prefix_matches_server: true
    cache:
      scope: private
      max_age_s: 0
      s_maxage_s: 0
      stale_while_revalidate_s: 0
      sets_cookie: true
      vary: [Cookie, Accept-Language]
      localized: true
      tenant_vary: true
      per_user: true
      auth: true
    security:
      secrets_in_client_props: false
      raw_records_to_client: false
      unfiltered_client_props: false
      server_actions:
        - {name: updateProfile, authn: true, authz: true, input_validation: true}
      csp:
        present: true
        mode: strict
        script_src: ["'self'"]
        dynamic_rendering: false
        nonce_per_request: false
    performance: {lcp_ms: 2000, inp_ms: 180, cls: 0.08}
    buffering: {proxy_buffering_disabled: true, compression_flush: true}
```

Server/client boundary pattern:

```tsx
// app/account/page.tsx (Server Component by default)
import { getCurrentUser } from "@/lib/auth";
import { AccountClient } from "./AccountClient";

export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");          // decide before streaming shell
  return <AccountClient displayName={user.displayName} />; // minimal serializable prop
}
```

Commands:

```bash
python3 scripts/ssr_contract.py assets/examples/ssr-valid.yaml
python3 scripts/ssr_contract.py assets/examples/ssr-risky.yaml
python3 tools/repo/seed_benchmark.py --only ssr-private-public-cache
python3 tools/repo/run_checks.py --only server-side-rendering
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| SSR contract | `python3 tools/repo/run_checks.py --only server-side-rendering` | Route declarations satisfy streaming/status/suspense, hydration, cache/Vary/Set-Cookie, prop/action/CSP, PPR, budget and buffering rules; warnings vs `--strict`; invalid schema exits 2 | Actual HTML/headers, hydration runtime, authorization, XSS safety or Core Web Vitals |
| Seeded defect | `python3 tools/repo/seed_benchmark.py --only ssr-private-public-cache` | A public cached authenticated route is detected with locator while clean routes pass | That production cache/CDN honors headers |
| Browser test | Playwright/real browser navigation, hydration error capture, direct Server Action POST probes | Rendered behavior, hydration mismatches, action authorization and error/status paths | All browsers/CDN/edge configurations |
| HTTP capture + headers | `curl -i`/CDN logs for status, `Cache-Control`, `Vary`, `Set-Cookie`, CSP | Headers and status codes actually sent; streaming chunks; proxy buffering | Browser-side enforcement of every CSP directive |
| Performance | Field RUM + throttled lab tests/WebPageTest/Lighthouse | Real and lab LCP/INP/CLS and byte impact | Causal proof of a single code change without comparison |
| Security | Bundle/source scan, CSP evaluator, authz tests on every action | Leaked server-only strings and missing auth/validation checks | Complete absence of vulnerabilities |

Limits: deterministic checks validate a route manifest, not the rendered app. Hydration mismatch,
CSP enforcement, cache poisoning, XSS, direct-POST authorization, streaming behavior and Core Web
Vitals require browser/HTTP/runtime evidence and review.

## Checklist

- [ ] Every route has explicit rendering mode, audience/auth, family/framework and cache scope.
- [ ] Streaming routes decide status/redirect/notFound before shell flush; Suspense fallbacks are
      intentional and LCP candidates are reviewed; buffering layers are checked.
- [ ] Server/Client boundaries pass minimal serializable props; no secrets/raw unfiltered records to
      client components; server-only/DAL protections exist.
- [ ] Hydration sources are deterministic or mitigated; `useId`/`identifierPrefix` matches across roots.
- [ ] Public caches exclude per-user/auth/Set-Cookie content; tenant/localized `Vary` dimensions are
      present; stale-while-revalidate has freshness; CDN invalidation is defined.
- [ ] Every Server Action authenticates, authorizes object/tenant access and validates input.
- [ ] Strict CSP avoids unsafe-inline/unsafe-eval; nonce/hash strategy matches dynamic vs static/PPR
      rendering; Trusted Types considered; CSP missing/unsafe is reviewed.
- [ ] PPR routes enable Cache Components and understand caching boundaries for random/time/request data.
- [ ] LCP/INP/CLS and byte budgets are declared, measured and gated; hydration costs included.
- [ ] Runtime browser, header capture and direct-action security tests exist.

## Sharp edges

- **Streaming cannot change status.** Once the shell flushes, a later error/notFound/redirect cannot
  change the status code to 4xx/5xx. Decide before streaming; test error paths.
- **Static shell vs per-request nonce.** Next.js CSP docs note nonce-based CSP needs dynamic rendering
  and is incompatible with PPR; verify current framework behavior before choosing both.
- **`suppressHydrationWarning` is narrow.** React documents it as a one-level escape hatch, not a fix
  for wrong markup or nondeterministic data.
- **Server Components are server-only, Client Components are not client-only for execution.** Client
  Components can run on the server during prerender and their props are serialized to the browser.
- **Server Actions are directly reachable.** Do not rely on the UI hiding the action or on middleware
  alone; re-check authn/authz and validate input inside each action; restrict allowed origins.
- **`Set-Cookie` does not stop shared caching by itself.** RFC 9111 warns caching sensitive info is
  the origin's responsibility; set explicit `Cache-Control: private`/`no-store` grading.
- **`Vary: *` never matches and can defeat caching.** Over-varying hurts hit rate; under-varying
  leaks/mixes content. Use exact dimensions.
- **`stale-while-revalidate` needs freshness.** RFC 5861 defines it after the freshness lifetime;
  without max-age/s-maxage there is no fresh window to serve stale from.
- **CSP is not XSS prevention alone.** W3C CSP is defense in depth; output encoding, safe templating,
  Trusted Types and dependency hygiene remain necessary.
- **SSR does not guarantee better Web Vitals.** Streamed HTML with heavy hydration, serialized
  payloads or late data fetches can worsen INP/LCP; measure field and lab.

## Related skills

- `frontend` — React/Vue/Next.js basics, components and hooks.
- `caching-strategies` — HTTP cache semantics, TTL math, stampede protection, ETag/Vary.
- `http-payload-optimization` — HTML/JS/request byte budgets and payload tooling.
- `performance-engineering` — measurement statistics, percentiles and regression gates.
- `performance-optimization` — profiling, caching, frontend/backend performance guidance.
- `security-practices`, `injection-defense`, `internal-leak-scan` — secure coding, XSS/injection
  scanning, source/bundle/props leak checks.
- `authorization-design` — RBAC/ABAC/object-level authorization for Server Actions and data access.
- `privacy-engineering` — PII inventory, minimization and leakage controls.
- `data-access-patterns` — DAL, N+1 queries, transactions and pagination.
- `observability-engineering` — RUM, server timing, cache hit/miss and error metrics.
- `test-architecture` — browser/e2e tests, fixtures, contract tests and flake control.
- `api-design`, `backend` — route handlers, API contracts and server implementation.

## Reference files

- [references/react-nextjs.md](references/react-nextjs.md) — React DOM streaming/hydration APIs,
  Server Components/client boundaries, Next.js App Router, Cache Components/PPR, React Router modes
  and data loading.
- [references/streaming-caching-security.md](references/streaming-caching-security.md) — streaming
  HTTP/proxy/CSP interactions, RFC 9111/5861 cache rules, Server Action security, CSP nonces and
  Trusted Types.

## Sources

- [React: Server React DOM APIs](https://react.dev/reference/react-dom/server), [renderToPipeableStream](https://react.dev/reference/react-dom/server/renderToPipeableStream), [hydrateRoot](https://react.dev/reference/react-dom/client/hydrateRoot) — streaming shell, status constraints, hydration mismatch causes, suppression, `identifierPrefix` and recoverable errors.
- [React: Server Components](https://react.dev/reference/rsc/server-components), [use client](https://react.dev/reference/rsc/use-client), [useId](https://react.dev/reference/react/useId) — RSC boundaries, serializable props, client module graph, identifier prefix requirements.
- [React 19 blog: hydration errors](https://react.dev/blog/2024/12/05/react-19) — `Date.now()`, `Math.random()`, locale formatting, `typeof window` examples.
- [Next.js: Streaming](https://nextjs.org/docs/app/guides/streaming) — HTML/RSC streaming, static shell, Suspense effects, status constraints, proxy/CDN/compression buffering and verification.
- [Next.js: Caching / Cache Components](https://nextjs.org/docs/app/getting-started/caching) — `cacheComponents`/PPR, `use cache`, cache keys, static shell, runtime/request data and CDN layers.
- [Next.js: Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components), [Server and Client Boundary](https://nextjs.org/docs/app/guides/server-and-client-boundary) — default Server Components, client boundaries, serialization and streaming promises.
- [Next.js: Data Security](https://nextjs.org/docs/app/guides/data-security) — server-only/DAL/taint, direct Server Action POST, authn/authz/input validation, allowed origins and render side effects.
- [Next.js: Content Security Policy](https://nextjs.org/docs/app/guides/content-security-policy) — per-request nonce via proxy, dynamic rendering requirement, PPR incompatibility, unsafe-inline/eval caveats and SRI.
- [React Router: Rendering Strategies](https://reactrouter.com/start/framework/rendering), [Data Loading](https://reactrouter.com/start/framework/data-loading), [Picking a Mode](https://reactrouter.com/7.18.7/start/modes), [ServerRouter](https://api.reactrouter.com/v7/functions/react-router.ServerRouter.html) — SSR/SPA/static modes, loaders/clientLoader, server entry and nonce/hydration behavior.
- [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html), [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111.html) — HTTP semantics; Vary matching, cache poisoning and sensitive/Set-Cookie caching.
- [RFC 5861: HTTP stale controls](https://www.rfc-editor.org/rfc/rfc5861.html) — stale-while-revalidate/stale-if-error after freshness.
- [W3C Content Security Policy Level 3](https://www.w3.org/TR/CSP3/), [W3C Trusted Types](https://www.w3.org/TR/trusted-types/) — nonce/hash/strict-dynamic, defense-in-depth caveats, typed DOM sink policies.
- [web.dev: Web Vitals](https://web.dev/articles/vitals) — LCP 2.5 s, INP 200 ms, CLS 0.1 at the 75th percentile; field vs lab measurement.
- [Node.js Stream docs](https://nodejs.org/api/stream.html) — buffering/highWaterMark thresholds and stream backpressure behavior (not a strict memory limit).
