# Streaming, Caching, Security and Budgets

## Streaming HTTP contract

1. Resolve auth, redirect, notFound and cache headers before sending the shell. Once bytes flush,
   status/headers cannot be rewritten.
2. Choose shell boundary deliberately: send static/non-critical shell early; wrap slow personalized
   sections in Suspense with intentional fallbacks. LCP candidates inside late Suspense can delay
   LCP; fallback swaps can cause CLS.
3. Verify the full delivery chain: server compression flush, reverse proxy/CDN buffering, HTTP
   client behavior (including Safari/curl/bots) and error handling if a stream aborts mid-way.
4. Measure streaming's effect on TTFB, LCP, INP and CLS. SSR/streaming is not automatically faster.
5. On error midstream, you cannot change status to 500; the client must handle partial HTML/RSC and
   recovery. Test this path.

## Cache and CDN rules

- **Public/shared cache only for public content.** Auth/per-user/tenant pages use `private` or
  `no-store`; never cache personalized HTML on a shared edge key without correct isolation.
- **`Set-Cookie` does not automatically stop shared caching** (RFC 9111 §7.3 warns origins are
  responsible for not caching sensitive information). Send explicit `Cache-Control: private`/
  `no-store` and protect cache keys.
- **`Vary` must include every representation selector** (RFC 9111 §4.1). Localized routes need
  `Accept-Language`; tenant/personalized variants need a cookie/tenant key or separate cache.
  `Vary: *` never matches and effectively prevents caching. Over-varying reduces hit rate;
  under-varying mixes/leaks content. Cache poisoning is a stated risk (RFC 9111 §7.1).
- **Freshness and stale:** `max-age`/`s-maxage` define freshness; RFC 5861
  `stale-while-revalidate`/`stale-if-error` apply after freshness. A stale window with no positive
  freshness is a contract mistake. Invalidation on deploy/data change must be defined.
- **Next.js Cache Components:** use explicit cache keys/lifecycle (`use cache`, `cacheLife`,
  private/remote variants where supported) for cacheable server data; do not cache per-request
  cookies/headers unintentionally; pin version and test PPR/static shell behavior.
- **Compression/CDN buffering:** gzip/Brotli/proxy buffering can delay or defeat streaming; ensure
  flush behavior is configured and tested. Node.js `highWaterMark` is a stream threshold, not a
  strict memory cap; cap app/edge buffering separately.

## Server Action and data boundary security

Treat every Server Action or RPC mutation as a public endpoint:

1. Authenticate the caller inside the action (not only in layout/middleware).
2. Authorize object/tenant-level access: verify the caller can modify the target identifier;
   do not trust a client-supplied id/tenant/role. Use `authorization-design` patterns.
3. Validate and normalize input with a schema; reject extra/unknown fields; enforce size/rate limits.
4. Avoid leaking secrets/raw records in serialized props to Client Components. Use server-only
   modules, a data access layer and taint APIs where available; minimize props to UI needs.
5. Restrict allowed origins/CORS for actions; keep action closures safe (Next.js docs discuss
   encrypted closures and do not assume encryption replaces authorization).
6. Avoid side effects in render (emails, mutations, logs with secrets); use actions/route handlers.
7. Consider CSRF/same-site/origin checks for cookie-authenticated mutations; follow framework docs.
8. Protect server-only code from accidental client bundles (`server-only`/DAL patterns) and scan
   client artifacts for internal strings with `internal-leak-scan`/secret-scan.
9. Inspect Proxy/middleware behavior: middleware is not a complete auth boundary; every action,
   route handler and data loader still enforces authorization.

## CSP, nonces and Trusted Types

- Prefer a strict CSP with nonce/hash/strict-dynamic, avoiding `'unsafe-inline'` and `'unsafe-eval'`
  in `script-src`. CSP is defense in depth; continue output encoding and safe templates.
- Per-request nonce requires dynamic HTML generation; confirm your framework/docs version. Next.js
  docs state nonce-based CSP requires dynamic rendering and is incompatible with PPR. For static/
  PPR shells consider hash/strict-dynamic or a framework-supported strategy, and test it.
- In React streaming, pass `nonce` so streamed scripts carry it; do not hardcode/reuse a nonce
  across requests. Verify CSP in response headers, not only in config files.
- W3C Trusted Types can lock DOM XSS sinks to typed values created by policies; use
  `require-trusted-types-for 'script'`/`trusted-types` progressively and test third-party scripts.
- Security headers and CSP should be checked on actual responses, including error pages and cached
  responses; CDN transforms can break hashes/nonces.

## Core Web Vitals and byte budgets

Official web.dev thresholds at the 75th percentile:

| Metric | Good | Meaning |
|---|---|---|
| LCP | <= 2.5 s | Largest content paint load responsiveness |
| INP | <= 200 ms | Interaction responsiveness |
| CLS | <= 0.1 | Visual stability |

- Set per-route budgets for LCP/INP/CLS and HTML/JS bytes in the manifest; compare declared route
  metrics; still measure field RUM + lab (Lighthouse/WebPageTest) under throttling.
- SSR-specific performance risks: heavy hydration JS, oversized RSC payload/serialized props,
  sequential data waterfalls, late Suspense/LCP, fallback layout shift, blocking third-party scripts.
- Use `performance-engineering` for measurement methodology and `http-payload-optimization` for
  payload budget scripts; avoid duplicating metrics tools here.

## Runtime proof checklist

- [ ] Browser test: first SSR HTML, streaming chunks, hydration warnings, client navigation.
- [ ] HTTP capture: status, headers, `Cache-Control`, `Vary`, `Set-Cookie`, CSP nonce/hashes.
- [ ] Auth tests: direct POST to every Server Action with unauthenticated/other-tenant/other-user
      and invalid inputs; confirm deny/validation.
- [ ] Cache tests: two users/locales/tenants never share private HTML; CDN invalidation works.
- [ ] Performance: throttled mobile lab + field RUM for LCP/INP/CLS and byte budgets.
- [ ] CSP/CSP-report-only checks in browser; Trusted Types compatibility with third-party scripts.
- [ ] Error path: thrown loader/component midstream, 404/redirect auth failures and offline/slow
      stream behavior.
- [ ] Client bundle scan for server-only/secret/internal strings.
