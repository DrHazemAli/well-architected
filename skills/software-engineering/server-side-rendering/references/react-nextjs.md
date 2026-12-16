# React, Next.js and React Router SSR Notes

## React DOM server APIs and hydration

- Node.js `renderToPipeableStream` and Web Streams `renderToReadableStream` are the server
  streaming APIs. `onShellReady` fires when the shell is ready to pipe; `onShellError` handles
  shell failure; `onAllReady` waits for all content (less streaming benefit).
- Once streaming starts, the HTTP status code cannot be changed. Decide status/redirect/notFound
  before flushing the shell. Use `nonce` on streamed scripts for CSP (per React docs) and
  `identifierPrefix` when multiple roots or server-rendered HTML use `useId`.
- `hydrateRoot` expects client first render to match server HTML. Mismatch causes include
  `Date.now()`, `Math.random()`, locale/time formatting differing between server/client, branching
  on `typeof window`/`localStorage`/`navigator`, invalid HTML nesting, and wrong CSS-in-JS class
  generation. `suppressHydrationWarning` only suppresses one level and is not a general fix.
- `react-dom/server` exports server APIs; browser APIs are not available in Server Components.
  Async Server Components can suspend; combine with Suspense/streaming when appropriate.
- `'use client'` marks a module and its transitive imports as client code. Client Components
  receive serializable props; functions/classes/non-serializable values are not supported unless a
  framework action/reference mechanism is used. Server Components have no directive and can pass
  props to Client Components.

## Next.js App Router (docs checked 2026-12-16)

- **Streaming:** serves HTML stream + RSC payload; client navigation fetches only the RSC payload.
  Static shell appears early; `loading.tsx`/Suspense fallbacks show pending UI. Streaming status
  constraints apply; `redirect`/`notFound` mid-stream are problematic. Bots/crawlers, proxies,
  compression, CDN and some clients may buffer streams — verify actual delivery in production.
- **Caching / Cache Components:** current docs describe `cacheComponents` (including
  `partialPrefetching`), `use cache`, `cacheLife`, `use cache: private/remote`, static shells and
  PPR, runtime APIs such as cookies/headers/params and Suspense boundaries, prerendering/CDN and
  cache keys. Random/time/request data need explicit caching boundaries. Cache Components/PPR is
  a moving target: pin framework version and re-verify behavior for your deploy target.
- **Server/Client Components:** Server Components are the default; Client Components are needed for
  state/effects/browser APIs; pass serializable data; Client Components still execute on the server
  during prerender. Keep server-only modules/DAL/taint protections; props serialize to the browser.
- **Data Security:** treat Server Actions as reachable by direct POST. Re-check authentication,
  object/tenant authorization and input validation inside every action; restrict allowed origins;
  avoid side effects in render; use DAL/server-only modules and taint APIs; audit email/push/payment
  boundaries. Do not put secrets or raw database records in client props.
- **CSP:** per-request nonce is generated in proxy/middleware; nonce-based CSP requires dynamic
  rendering; Next.js docs state PPR is incompatible with nonce-based CSP. `'unsafe-inline'`/
  `'unsafe-eval'` weaken CSP; SRI support is still experimental per docs. Verify the exact version
  behavior before combining nonce with static shells/PPR.

## React Router Framework Mode

- React Router supports Client Side Rendering, Server-Side Rendering and static
  pre-rendering (`ssr: true/false`, deployment targets). Framework mode uses route modules and a
  Vite plugin; React Router v7 is the successor to Remix v2.
- Server `loader` runs for SSR and client navigation; `clientLoader` can run in browser; both can
  be used together for optimizations/caching; pre-render loaders support static generation.
- `ServerRouter`/`entry.server.tsx` builds the HTML response; supports nonce/context and hydration
  configuration. Check the selected mode's deployment server, streaming and error behavior; do not
  assume Next.js App Router semantics apply unchanged.
- React Router/Remix data streaming uses `<Await>`/Suspense around deferred promises; design status,
  error and Suspense fallback behavior explicitly.

## Mode comparison (framework-neutral)

| Mode | HTML on first request | Cache/key properties | Main risks |
|---|---|---|---|
| CSR | Mostly shell + JS | Easy CDN static, but content depends on client fetch | Slow first content, client data leaks, weaker SEO |
| SSR | Full HTML per request | Dynamic/personalized; cache key must include audience/Vary | Server load, status/data/auth timing, hydration cost |
| Streaming SSR | Shell early + chunks | Dynamic; cannot change status after flush | Buffering layers, fallback CLS/LCP, midstream errors |
| SSG | Prebuilt HTML | Cheap public CDN; invalidation needed | Stale content/personalization mistakes |
| PPR/Cache Components | Static shell + dynamic holes | Frame caches shell; dynamic parts need cache boundaries | Framework/version coupling, nonce incompatibility, data leakage |

## Sources

See the `Sources` section in [SKILL.md](../SKILL.md) for the verified primary links (React,
Next.js, React Router, RFCs, W3C, web.dev).
