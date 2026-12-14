# Aligning teams with bounded contexts

## Conway's law

Melvin Conway observed that organisations produce designs whose structure is a copy of the
organisation's communication structure. Martin Fowler's guidance:

- Do not ignore it; at minimum, design an architecture that fits how people communicate.
- The **inverse Conway maneuver** changes team communication patterns deliberately to encourage
  the desired architecture. Expect it to take time with rigid legacy systems; take small steps
  and watch for feedback.
- Evolve module decomposition and team organisation together over the life of the system.
- Avoid teams organised by layer or lifecycle (front end, back end, testing); they create
  hand-offs and layered architectures that slow feature work.
- Use DDD bounded contexts to group people around a shared language and subject matter.
- Distance (buildings, cities, time zones) reduces communication; keep interfaces between
  distant teams well defined and narrow.
- A small group of a dozen or two people communicating informally will tend to build a monolith,
  and that is fine.

## Team Topologies vocabulary

Four team types:

| Team type | Role | Relation to bounded contexts |
|-----------|------|------------------------------|
| Stream-aligned | Aligned to a flow of work, usually a segment of the business domain | Owns one or a few related bounded contexts end to end |
| Platform | Provides a compelling internal product that accelerates stream-aligned teams | Owns generic technical capabilities (deployment, messaging, observability, identity integration) |
| Enabling | Helps stream-aligned teams overcome obstacles; detects missing capabilities | Coaches teams on DDD, testing, security; does not own contexts long term |
| Complicated subsystem | Owns a part that needs deep specialist knowledge (maths, algorithms, codecs) | Owns a context with high model complexity (pricing engine, routing optimiser) |

Three interaction modes:

| Mode | Meaning | Typical context-map relationship |
|------|---------|----------------------------------|
| Collaboration | Work together for a defined period to discover new things | Partnership |
| X-as-a-Service | One team provides, the other consumes with minimal coordination | Open host service / customer-supplier |
| Facilitation | One team helps and mentors another | Enabling team with a stream-aligned team |

Cognitive load limits how much complexity a team can absorb; overloaded teams decide worse and
slow down. Use it as a sizing constraint on context ownership.

## Assigning ownership

1. Start from the context map and the subdomain classification.
2. Give each core context to a stream-aligned team with the strongest domain and engineering
   skills; avoid splitting a core context across teams.
3. Group closely related supporting contexts under one team if the combined load is manageable.
4. Move generic capabilities to bought products or a platform team offering them as a service.
5. Give complicated-subsystem teams only the specialised context, with a clear published
   interface.
6. Record the interaction mode for each team pair, and an expected end date for collaboration
   modes.
7. Check load per team: number of contexts, deployable units, on-call scope, number of
   dependencies. Rebalance if one team is the bottleneck for many others.

## Signals that teams and boundaries are misaligned

| Signal | Likely cause | Response |
|--------|--------------|----------|
| Every feature needs several teams to release together | Boundaries cut across the flow of change | Redraw contexts around capabilities, or merge teams |
| One team blocks many others | Shared component owned by a feature team | Turn it into a platform offering or split it |
| Team cannot explain its own domain language | Team owns unrelated contexts | Reassign or merge contexts |
| Constant collaboration mode with no end | Wrong boundary or missing platform | Make the interface explicit (X-as-a-service) or merge |
| Architecture drifts back to old structure | Team structure unchanged | Plan an inverse Conway move |

## Applying it on Azure

- Map ownership onto landing zones and subscriptions so each team can deploy its contexts
  independently (`azure-landing-zones`).
- Platform teams offer shared services (messaging namespaces, API Management, observability) as
  self-service products with clear contracts (`platform-engineering`).
- Give each context its own data store and identity (managed identity) so ownership is
  enforceable, not just documented (`enterprise-identity-access`).
