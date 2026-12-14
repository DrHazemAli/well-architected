# Invalidation, key design and HTTP caching

## Invalidation strategies

| Strategy | How | Staleness | Use when |
|---|---|---|---|
| TTL only | Entry expires T seconds after it was written | Up to T | Staleness of T is acceptable; writers are not under your control |
| Delete on write (cache-aside) | Writer commits to the store, then deletes the key | Short race window, then fresh | You own the write path |
| Update on write (write-through) | Writer updates store and cache in the same operation | None for that writer's readers | Read-after-write must hold |
| Event-driven | Store change events (outbox, change data capture) delete or update keys | Event lag | Many writers, or writers in other services |
| Versioned keys | Key includes a version (`product:42:v7`); writers bump the version | None once the new version is read | Large or composite values; avoids the delete race |
| Generation per namespace | Key includes a namespace generation; bump it to invalidate a whole group | None after bump; old keys age out by TTL | Invalidate "everything for tenant X" without scanning |

Order matters in cache-aside: update the store before removing the cached item. If the item is
removed first, a reader can miss, read the old value from the store and cache it again.

Even with the right order, this interleaving leaves a stale entry until the TTL expires:

1. Reader misses and reads the old row.
2. Writer commits the new row and deletes the key.
3. Reader writes the old row into the cache.

Mitigations: a TTL bounded by the staleness budget; versioned keys; or a conditional write that
refuses to overwrite a newer version.

## Key design

- `<service>:<entity>:<id>:v<schema-version>`, plus every dimension that changes the value:
  tenant, locale, currency, feature-flag cohort, permission scope.
- Hash long or user-supplied parts, but keep a readable prefix for operations.
- Never build keys only from data the client controls when the value depends on authorization.

## TTL choice

1. Start from the staleness budget: TTL ≤ budget.
2. Model hit ratio per key class with `scripts/cache_calc.py`; if a class stays cold at the
   maximum acceptable TTL, do not cache it (or cache it in a small separate tier).
3. Add jitter (for example ±10%) to TTLs set in bulk, so entries written together do not expire
   together.
4. For hot keys whose refill is slow, add coalescing and early refresh instead of raising the TTL
   beyond the budget.

## HTTP caching (RFC 9111)

A response is fresh while its freshness lifetime is greater than its current age. A shared cache
takes the lifetime from `s-maxage`, then `max-age`, then `Expires`; without any of them it may use
a heuristic.

| Directive | Meaning |
|---|---|
| `max-age=N` | Stale after N seconds |
| `s-maxage=N` | Overrides `max-age` for shared caches (CDNs, proxies) |
| `no-store` | No cache may store any part of the request or response |
| `no-cache` | May be stored, but must be revalidated with the origin before each reuse |
| `private` | Shared caches must not store it; the browser may |
| `public` | Any cache may store it, even where it otherwise could not |
| `must-revalidate` | Once stale, must not be reused without successful revalidation |
| `Vary: <headers>` | The named request headers are part of the cache key |

Validation: send `ETag` or `Last-Modified`; caches revalidate with `If-None-Match` or
`If-Modified-Since` and the origin answers `304 Not Modified` without a body when nothing changed.

`stale-while-revalidate` and `stale-if-error` are extension directives defined in RFC 5861, not
in RFC 9111; check that your CDN supports them before relying on them.

Route checklist:

| Route kind | Suggested header |
|---|---|
| Fingerprinted static asset | `public, max-age=31536000, immutable` |
| Public HTML or API read | `max-age` small, `s-maxage` larger, plus `ETag` |
| Authenticated per-user data | `private, no-cache` (or `no-store` when sensitive) |
| Mutations and one-time tokens | `no-store` |

## Sources

- [Microsoft, Cache-Aside pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside)
- [RFC 9111, HTTP Caching](https://rfc-editor.org/rfc/rfc9111.html)
