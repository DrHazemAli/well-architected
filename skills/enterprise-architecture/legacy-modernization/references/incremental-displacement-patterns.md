# Incremental displacement patterns

Deep reference for the `legacy-modernization` skill. Draws on Martin Fowler's site
(Strangler Fig, Branch by Abstraction, and Patterns of Legacy Displacement by Ian
Cartwright, Rob Horn and James Lewis) and the Azure Architecture Center pattern pages.

## The four activities

Cartwright, Horn and Lewis frame legacy displacement as four activities (not a strict
sequence):

1. Understand the outcomes you want to achieve.
2. Decide how to break the problem into smaller parts.
3. Successfully deliver the parts.
4. Change the organization so this can continue.

## Finding seams

Legacy systems rarely have clean boundaries. Look for:

- **Business seams:** business capabilities, value streams, product lines. Extract a
  product line or value stream end to end rather than a technical layer.
- **Technical seams:** HTTP or RPC entry points, message queues, batch files, database
  writes (triggers or CDC), UI routes, scheduled jobs, reports.
- **Organizational seams:** stable parts of the organization to structure teams around.

Event Storming and value stream mapping are named techniques for discovering them.

## Strangler fig

Grow the new system around the old one and move behaviour across gradually.

Azure Architecture Center phases:

1. Introduce a facade that routes almost everything to legacy.
2. Implement pieces in the new system and shift routes incrementally.
3. When nothing depends on legacy, route everything to the new system and decommission.
4. Remove the facade (or keep it as an adapter for legacy clients).

Considerations:

- Both systems may need shared services or data stores during transition.
- The facade must not become a single point of failure or bottleneck.
- Design new components with clear boundaries so they can be strangled later too.
- When legacy components cannot be modified, a database can publish changes to new
  services through triggers or change data capture.

Do not use when requests cannot be intercepted, when the legacy system cannot be changed
to disable migrated features, when the system is small and simple to replace whole, or
when the original must be decommissioned quickly.

## Anti-corruption layer (ACL)

A translation layer (facade or adapter) between subsystems with different models,
semantics or protocols, from Eric Evans's Domain-Driven Design. Each side keeps its own
model.

Considerations from the Azure pattern page:

- Adds latency and is another component to deploy, monitor and scale.
- Maintain and monitor consistency across the boundary (sagas, compensating transactions).
- It bridges trust boundaries: validate and sanitize input there.
- Use correlation IDs and structured logs to diagnose translation failures.
- Apply retry, circuit breaker and bulkhead; it can become a single point of failure.
- Keep business rules and orchestration out of it.
- Decide whether it is permanent or retired with the migration.

Distinguish an ACL protecting the new domain from an external system (permanent) from a
legacy mimic that exists only during transition.

Azure example from the pattern page: API Management for exposure, authentication and
rate limiting; Azure Functions for domain mapping; Azure Monitor and Application Insights
for translation metrics; an asynchronous variant using Service Bus, Event Grid or Event
Hubs to decouple from legacy throughput limits.

## Legacy mimic

The new system honours an existing, often implicit, contract so the old system does not
notice the change.

| Kind | What it does | Example |
|------|--------------|---------|
| Service-providing mimic | Wraps a new implementation behind the legacy interface so legacy callers keep working | An event interceptor consumes legacy events so a new fulfilment system can process orders |
| Service-consuming mimic | The new system calls not-yet-replaced systems through their existing interfaces | New metrics are written into the legacy reporting database in its schema so old reports keep working |

Mimics are transitional; the contracts they satisfy are often implicit, so discover them
with characterization tests and production traffic samples.

## Event interception

Intercept updates to system state and route some of them to the new component. Useful
when there is no request boundary to put a facade on, for example batch or
message-driven systems.

## Divert the flow and revert to source

- **Divert the flow:** move cross-organization activities away from the legacy system
  first, so later steps have fewer dependents.
- **Revert to source:** find the originating source of data and integrate with it
  directly instead of with a legacy copy.

## Branch by abstraction

For replacing a widely used library, framework or module inside one codebase while
continuing to release:

1. Add an abstraction layer over how one part of the code uses the current supplier.
2. Migrate all callers to the abstraction (improve tests as you go).
3. Build the new supplier behind the same abstraction; switch one part at a time,
   optionally behind feature flags and comparing outputs.
4. Move the rest, delete the old supplier, and remove the abstraction if no longer needed.

Every step leaves the system building and running.

## Dark launching, canary release, parallel running

| Technique | What it proves | How |
|-----------|----------------|-----|
| Dark launching | Performance and stability of a new backend | Call it in production without using its results |
| Canary release | Behaviour with real users at limited blast radius | Route a small share of users or traffic, then expand |
| Parallel running | Functional equivalence on real data | Run old and new on the same inputs, compare outputs automatically, investigate every difference; the old system remains the system of record until the agreed exit criteria are met |

Parallel running is the right choice for calculations, pricing, billing, risk and
regulatory reporting where a silent difference is expensive. Budget for the comparison
tooling and the people to triage differences; agree up front which differences are
acceptable (for example rounding fixes).

## Transitional architecture

Facades, mimics, interceptors, sync jobs and comparison harnesses are transitional
architecture: built to be removed. Fowler argues their cost is outweighed by lower risk
and earlier value, but only if they are actually removed.

For each transitional component record: purpose, owner, the condition that allows
removal, target removal date, and the decommission task in the backlog.

## Feature parity: the trap

Promising users exactly what exists today seems safe but means specifying all current
behaviour (much of it unwanted) and leads towards a single big-bang cutover. Prefer
outcome-based slices and let users drop functions they no longer need.
