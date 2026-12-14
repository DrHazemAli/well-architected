---
name: multi-tenancy-architecture
description: >-
  Designs and reviews multitenant SaaS architectures: choosing silo, pool or bridge per tier and per
  component, tenant identity and context propagation, data isolation (database, schema or row per
  tenant, PostgreSQL row-level security), noisy-neighbour controls (per-tenant rate limits, quotas,
  metrics), tenant-aware caching, onboarding and tier upgrades, with a deterministic checker that
  finds SQL touching tenant-scoped tables without a tenant predicate and validates a tenancy model
  file. Use when the user builds a SaaS or B2B platform, asks "database per tenant or shared
  tables", adds tenant_id columns or row-level security, worries about cross-tenant data leaks or
  noisy neighbours, or designs pricing tiers with different isolation.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "multi-tenancy, saas, tenant isolation, silo, pool, bridge, row-level security, noisy neighbor, tenant context, deployment stamps, tiers"
---

# Multi-Tenancy Architecture

A multitenant system serves many customers from shared code and, usually, shared infrastructure.
A good design chooses isolation per component and per tier on purpose (not one answer for
everything), derives the tenant from authenticated identity on every request, enforces data
isolation in the database as well as in code, stops any one tenant from degrading the others,
and can move a tenant between tiers or stamps without a rewrite.

## When to use

- Designing a SaaS or B2B platform, or adding tenants to a single-customer system.
- Choosing database-per-tenant, schema-per-tenant or shared tables with a tenant column.
- Reviewing code for cross-tenant data leaks, or adding row-level security.
- One tenant's load slows others down (noisy neighbour), or tiers need different isolation.

## When not to use

- Who may do what inside one tenant (roles, permissions, policies): use `authorization-design`.
- Identity federation, SSO and tenant sign-in: use `enterprise-identity-access`.
- Sharding for scale without tenant semantics: use `data-partitioning`.
- Multi-region deployment and stamps for availability: use `mission-critical-architecture`.
- Product and billing features of SaaS apps: use `saas-platforms`.

## Core principles

1. **Isolation is a spectrum, chosen per component.** The AWS SaaS Lens names three models:
   silo (dedicated resources per tenant), pool (shared resources) and bridge (a mix, some
   components siloed and others pooled). Choose per component and per tier, driven by compliance,
   noisy-neighbour risk and cost.
2. **The tenant comes from identity, never from input.** Resolve the tenant from a verified token
   claim or the authenticated principal once at the edge, put it in a request-scoped context, and
   pass it to every data access call. A tenant id in the body or query string is a request, not a
   fact.
3. **Enforce data isolation twice.** Application predicates (`WHERE tenant_id = ?`) plus a
   database control: separate databases or schemas, or row-level security. In PostgreSQL, an RLS
   table with no policy denies all rows, owners and `BYPASSRLS` roles bypass policies unless the
   table uses `FORCE ROW LEVEL SECURITY`.
4. **Every shared resource has a per-tenant limit.** Request rate limits, query time limits,
   concurrency caps and storage quotas per tenant, enforced before the shared resource. Azure's
   noisy-neighbour guidance lists resource governance, per-tenant monitoring and rebalancing.
5. **Measure per tenant.** Latency, errors, resource usage and cost per tenant id, so a noisy
   neighbour is visible and pricing tiers are backed by data.
6. **Tenant-aware everything.** Cache keys, queue messages, object-storage paths, logs, search
   indexes and background jobs all carry the tenant; a shared cache key without it leaks data.
7. **Plan movement from day one.** Tenants upgrade tiers and outgrow shards or stamps. Keep a
   tenant catalog that maps tenant to tier, stamp and data location, and make migration a tool,
   not a project.

## Workflow

1. **Classify tenants and tiers.** Expected count, size distribution, compliance needs and what
   each tier promises (isolation, performance, data residency).
2. **Choose the model per tier and component** (decision guide) and record it in a model file like
   `assets/examples/model-good.yaml`.
3. **Validate the model.** `python3 scripts/tenant_scope_check.py --model tenancy-model.yaml`
   checks tenant context, bridge composition, data isolation for pooled databases and
   noisy-neighbour controls.
4. **Build tenant context.** Middleware resolves the tenant from the token, rejects requests
   without one, and stores it in request-scoped context (`AsyncLocalStorage`, `contextvars`,
   scoped DI services) for repositories, caches, queues and logs.
5. **Enforce data isolation.** Pooled tables get a tenant column, composite indexes and unique
   constraints that start with it, and RLS (PostgreSQL) where available.
6. **Scan for unscoped SQL.** List tenant-scoped tables in `tenancy.yaml` and run
   `python3 scripts/tenant_scope_check.py --config tenancy.yaml src db` in CI (or
   `wa check run multi-tenancy-architecture tenant-scope-check -- --config tenancy.yaml src`).
   Every FAIL is a potential cross-tenant leak; intended cross-tenant jobs carry
   `tenant-scope: allow reason: ...`.
7. **Add noisy-neighbour controls**: per-tenant rate limits at the edge, quotas and query limits in
   the service, per-tenant metrics and alerts.
8. **Test isolation.** Integration tests that create two tenants and assert that every endpoint
   returns only the caller's data, including list, search, export and background-job paths.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Many small tenants, price-sensitive | Pool: shared tables with a tenant column, RLS, per-tenant limits | Lowest cost per tenant; isolation enforced in code and database |
| Regulated or very large tenants | Silo the data (database per tenant) or the whole stack | Physical isolation, per-tenant keys, backup and restore per tenant |
| Mixed customer base | Bridge: pooled compute, siloed database for premium tiers | Pays for isolation only where it is sold |
| Thousands of tenants, need blast-radius limits | Deployment stamps, each hosting a group of tenants | A failure or noisy tenant affects one stamp |
| Tenants need custom schema fields | Extension tables or JSON columns per tenant | Per-tenant DDL in a shared database does not scale |
| One tenant dominates load | Move it to its own stamp or silo tier | Rebalancing is a listed noisy-neighbour mitigation |
| Database supports row-level security | Enable and FORCE it, set the tenant per transaction | Defence in depth when an application predicate is missing |
| Per-tenant restore is a requirement | Database or schema per tenant | Restoring one tenant's rows out of a shared table is slow and risky |

## Examples

### Scan code and SQL for unscoped queries

```text
$ python3 scripts/tenant_scope_check.py --config assets/examples/tenancy.yaml assets/examples/app-leaky
FAIL: 8 SQL statement(s) in 2 file(s): 5 fail, 3 warn, 0 allowed
[FAIL] missing-tenant-predicate: assets/examples/app-leaky/ReportService.java:4: customers (alias c) has no predicate binding tenant_id to a tenant | SELECT c.id, c.name, sum(o.total) FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.tenant_id = ? GROUP BY c.id, c.name
[FAIL] missing-tenant-predicate: assets/examples/app-leaky/ReportService.java:8: orders has no predicate binding tenant_id to a tenant | SELECT id, total FROM orders WHERE id = ?
[FAIL] missing-tenant-predicate: assets/examples/app-leaky/cleanup.sql:2: order_items has no predicate binding tenant_id to a tenant | DELETE FROM order_items WHERE order_id = 42
[FAIL] insert-without-tenant: assets/examples/app-leaky/cleanup.sql:3: INSERT INTO orders does not set tenant_id | INSERT INTO orders (id, customer_id, total) VALUES (1001, 7, 99.50)
[FAIL] allow-without-reason: assets/examples/app-leaky/cleanup.sql:7: tenant-scope: allow needs 'reason: ...' (missing-tenant-predicate) | SELECT count(*) FROM orders
[WARN] or-in-tenant-statement: assets/examples/app-leaky/ReportService.java:10: OR next to a tenant predicate; make sure the tenant filter is ANDed around it | SELECT id FROM orders WHERE tenant_id = ? AND status = 'open' OR priority = 'high'
[WARN] tenant-column-updated: assets/examples/app-leaky/cleanup.sql:4: UPDATE assigns tenant_id on orders; rows can move between tenants | UPDATE orders SET tenant_id = 'b7' WHERE id = 1001 AND tenant_id = 'a1'
[WARN] missing-tenant-predicate: assets/examples/app-leaky/cleanup.sql:5: audit_events has no predicate binding tenant_id to a tenant; row-level security is declared, so the database still filters it | SELECT id FROM audit_events WHERE action = 'login'
```

The join in `ReportService.java` scopes `orders` but not `customers`: joining on `customer_id`
alone lets another tenant's customer with the same id appear. Joining on
`c.tenant_id = o.tenant_id` (as in `app-scoped/orders_repository.py`) links the two, and the
checker accepts it.

### Tenant context from the token (TypeScript, Node)

```typescript
import { AsyncLocalStorage } from "node:async_hooks";

type TenantContext = { tenantId: string };
const tenantStore = new AsyncLocalStorage<TenantContext>();

// Set once per request from the verified token, never from the body or query string.
export function withTenant<T>(claims: { tid?: string }, handler: () => Promise<T>): Promise<T> {
  if (!claims.tid) throw new Error("token has no tenant claim");
  return tenantStore.run({ tenantId: claims.tid }, handler);
}

export function currentTenant(): string {
  const ctx = tenantStore.getStore();
  if (!ctx) throw new Error("no tenant in context: refuse rather than query unscoped");
  return ctx.tenantId;
}

// Data access always takes the tenant from the context.
export async function listOrders(query: (sql: string, params: unknown[]) => Promise<unknown[]>) {
  return query("SELECT id, total FROM orders WHERE tenant_id = $1 ORDER BY id DESC LIMIT 50", [currentTenant()]);
}
```

### Row-level security in PostgreSQL (SQL)

```sql
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;   -- apply policies to the table owner too
CREATE POLICY tenant_isolation ON orders
    USING (tenant_id = current_setting('app.tenant_id')::uuid);
-- Per transaction, from the request's tenant context (parameterised):
--   SELECT set_config('app.tenant_id', $1, true);
```

The application role must not be a superuser or have `BYPASSRLS`. Without a `WITH CHECK` clause
the `USING` expression also checks inserted and updated rows. Unique and foreign-key checks
bypass RLS, so include `tenant_id` in those constraints.

### Per-tenant rate limit (Python)

```python
import time

class TenantRateLimiter:
    """Token bucket per tenant: `rate` requests per second, bursts up to `burst`."""

    def __init__(self, rate: float, burst: int, clock=time.monotonic):
        self.rate, self.burst, self.clock = rate, burst, clock
        self.buckets: dict[str, tuple[float, float]] = {}  # tenant -> (tokens, last refill time)

    def allow(self, tenant_id: str) -> bool:
        now = self.clock()
        tokens, last = self.buckets.get(tenant_id, (float(self.burst), now))
        tokens = min(self.burst, tokens + (now - last) * self.rate)
        if tokens < 1:
            self.buckets[tenant_id] = (tokens, now)
            return False  # answer 429 with Retry-After for this tenant only
        self.buckets[tenant_id] = (tokens - 1, now)
        return True
```

With `rate=5, burst=10`, a tenant sending 100 requests at once gets 10 through while another
tenant is unaffected. This bucket lives in one process; across a fleet, keep buckets in a shared
store or enforce limits at the gateway.

## Patterns and anti-patterns

```text
✅ Do: resolve the tenant from the verified token in middleware; repositories read it from context.
❌ Don't: trust tenantId from the request body, a query parameter or an unsigned header.

✅ Do: JOIN children ON c.tenant_id = o.tenant_id AND c.id = o.customer_id.
❌ Don't: JOIN on the id alone; ids are not unique across tenants in every design.

✅ Do: lead composite indexes and unique constraints with tenant_id.
❌ Don't: UNIQUE (email) in a pooled table; one tenant's users block another's sign-ups.

✅ Do: put the tenant in cache keys, message headers, storage paths and log fields.
❌ Don't: cache "GET /reports/summary" by URL in a shared cache.

✅ Do: per-tenant rate limits, quotas and metrics on every pooled tier.
❌ Don't: one global rate limit; the noisiest tenant consumes everyone's share.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `tenant-scope-check` (scan) | `python3 scripts/tenant_scope_check.py --config tenancy.yaml PATH... [--json]` | Every SQL statement it can see that reads or writes a listed table binds the tenant column (directly or through tenant-column joins); inserts set it; reasoned allows | SQL built by ORMs, query builders or string fragments far apart; views, procedures and dynamic table names; that the bound value is the current request's tenant (a literal passes); non-SQL stores. Regex-based, not a parser |
| `tenant-scope-check` (model) | `python3 scripts/tenant_scope_check.py --model model.yaml [--json]` | Each tier names silo, pool or bridge; bridges mix both; pooled databases declare data isolation; pooled compute has per-tenant rate limits; quotas and per-tenant metrics exist; the tenant context is not client-controlled | That the declared controls are implemented and effective; run isolation tests and load tests per tier |

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input. Pair the scanner with two-tenant
integration tests and database-enforced isolation; neither alone is enough.

## Checklist

- [ ] A tenancy model file lists every tier, its model per component, and passes `--model`.
- [ ] The tenant is derived from authenticated identity at the edge and is required in context.
- [ ] Pooled tables have a tenant column, tenant-leading indexes and constraints, and RLS where available.
- [ ] `tenant_scope_check.py --config` runs in CI over source and SQL; every allow has a reason.
- [ ] Caches, queues, storage paths, logs and jobs carry the tenant.
- [ ] Per-tenant rate limits, quotas and metrics exist for every shared resource.
- [ ] Two-tenant isolation tests cover list, search, export and background-job paths.
- [ ] A tenant catalog maps each tenant to tier, stamp and data location, and moving a tenant is scripted.

## Sharp edges

- **Background jobs lose the context** — a job enqueued in a request runs later without it. Put
  the tenant id in the message and restore context before any data access.
- **Superuser or owner connections skip RLS** — migrations and admin tools often connect as the
  table owner; use `FORCE ROW LEVEL SECURITY` and a separate non-owner application role.
- **Connection pools keep session settings** — a tenant set with session-level `SET` can leak to
  the next request on the same connection. Set it per transaction (`set_config(..., true)` or
  `SET LOCAL`).
- **Covert channels through constraints** — unique and foreign-key checks bypass RLS, so a
  duplicate-key error can reveal that another tenant has a value. Include `tenant_id` in them.
- **Per-tenant schemas multiply migrations** — thousands of schemas turn every migration into
  thousands; budget for it or prefer pooled tables with RLS.
- **Silo does not mean no shared parts** — identity, onboarding, billing and operations stay
  shared even in a silo model; they need tenant scoping too.

## Related skills

- `authorization-design` — permissions inside a tenant.
- `data-partitioning` — sharding tenants across databases.
- `caching-strategies` — tenant-aware cache keys and per-tenant quotas.
- `schema-migrations` — rolling schema changes across pooled and per-tenant databases.
- `saas-platforms` — product, billing and onboarding features (original skill).
- `mission-critical-architecture` — deployment stamps and regional scale units.

## Reference files

| File | Read it when |
|---|---|
| [references/isolation-models.md](references/isolation-models.md) | You compare silo, pool and bridge per component, or plan tenant onboarding and tier moves |
| [assets/examples/tenancy.yaml](assets/examples/tenancy.yaml) | You write the scanner config for your tables |
| [assets/examples/model-good.yaml](assets/examples/model-good.yaml) | You write a tenancy model file |

## Sources

- [AWS Well-Architected SaaS Lens, Silo, Pool, and Bridge Models](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/silo-pool-and-bridge-models.html) — definitions of silo (dedicated resources, shared identity and operations), pool (shared resources) and bridge (mixed per service, driven by regulatory and noisy-neighbour profile).
- [Microsoft, Tenancy models for a multitenant solution](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models) — single-tenant, fully multitenant, vertically and horizontally partitioned deployments; isolation as a spectrum; tenants versus deployments; stamps.
- [Microsoft, Noisy Neighbor antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/noisy-neighbor/noisy-neighbor) — definition; per-tenant monitoring, resource governance through throttling or rate limiting, rebalancing tenants across stamps, restricting expensive operations.
- [PostgreSQL: Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) — default deny, owners and BYPASSRLS bypass unless FORCE, USING implies WITH CHECK, referential integrity checks bypass row security (covert channels).
