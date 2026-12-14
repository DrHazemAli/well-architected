# Isolation models, tenant movement and noisy neighbours

Supporting detail for [../SKILL.md](../SKILL.md). The model file format is checked by
`scripts/tenant_scope_check.py --model`; see [../assets/examples/model-good.yaml](../assets/examples/model-good.yaml).

## Silo, pool and bridge per component

The AWS SaaS Lens uses three terms. They describe one component at a time, so a system is usually
a mix.

| Model | What is shared | Strengths | Costs |
|---|---|---|---|
| Silo | Nothing in that component; each tenant has its own resources (identity, onboarding and operations stay shared) | Strong isolation, per-tenant backup, restore, keys and placement; no noisy neighbours in that component | Cost per tenant, slower onboarding, fleet-wide changes repeated per tenant |
| Pool | Everything in that component; tenants share resources | Lowest cost, one deployment to change, fast onboarding | Isolation depends on code and database controls; noisy neighbours need explicit limits |
| Bridge | Some components siloed, others pooled | Pays for isolation only where compliance or load needs it | Two operating models to run and to test |

Typical bridge splits: pooled web and API tier with siloed databases for premium tenants; pooled
storage with per-tenant encryption keys; pooled compute with a dedicated queue per large tenant.

## Data isolation options

| Option | Isolation | Migrations | Per-tenant restore | Notes |
|---|---|---|---|---|
| Database per tenant | Strongest in the data tier | One run per database | Native | Connection count grows with tenants; needs a tenant catalog to route |
| Schema per tenant | Namespace separation in one database | One run per schema | Per schema | Catalog bloat and migration time grow with the tenant count |
| Shared tables + tenant column + RLS | Enforced by the database per row | One run | Hard (filtered export) | Indexes and unique constraints lead with the tenant column |
| Shared tables + tenant column only | Application code only | One run | Hard | The checker's `tenant_column` isolation is a WARN for this reason |

PostgreSQL row security essentials (see the Row Security Policies page):

- Enabling RLS with no policy means default deny for roles subject to it.
- Superusers and roles with `BYPASSRLS` always bypass it; the table owner bypasses it unless
  `ALTER TABLE ... FORCE ROW LEVEL SECURITY` is set.
- `USING` filters existing rows; `WITH CHECK` checks new rows; with only `USING`, it is used for both.
- Unique, primary-key and foreign-key checks bypass row security, which can reveal that a value
  exists in another tenant. Put the tenant column into those constraints.
- `TRUNCATE` and `REFERENCES` are not subject to row security.

## Deployments and stamps

Microsoft's tenancy-models guidance separates the logical tenant from the deployment that hosts
it: one deployment per tenant, one shared deployment, or many shared deployments (stamps), each
hosting a group of tenants. Stamps cap the blast radius and the number of tenants any one failure
or noisy neighbour can reach. Keep a tenant catalog: tenant id, tier, stamp, region, data
location and status. Routing reads it; onboarding and moves write it.

## Moving a tenant

A tier upgrade from pool to silo, or a rebalance between stamps, follows the same steps:

1. Provision the target (database, schema or stamp) from the same templates as new tenants.
2. Copy the tenant's data, then keep it in sync (change data capture or dual writes) until the
   lag is small.
3. Put the tenant in a short read-only or write-pause window, finish the sync and verify row
   counts and checksums per table.
4. Switch the tenant catalog entry; routing follows the catalog, not configuration files.
5. Keep the source read-only for a rollback window, then delete the tenant's rows there.

Script this; a move done by hand once is a move nobody can repeat.

## Noisy-neighbour controls

Microsoft's Noisy Neighbor antipattern recommends monitoring per tenant, resource governance
(throttling or rate limiting), rebalancing tenants across stamps and restricting expensive
operations. In practice:

| Resource | Control |
|---|---|
| Requests | Per-tenant token bucket at the gateway; 429 with `Retry-After` |
| Database time | Per-tenant concurrency caps in the service; statement timeouts; heavy reports on replicas |
| Background work | Per-tenant queues or fair scheduling so one tenant's backlog does not starve others |
| Storage | Quotas per tier, enforced at write time |
| Cache | Tenant in every key; per-tenant memory budgets where the cache supports them |

Alert on a tenant's share of a shared resource, not only on the total.
