---
name: strategic-ddd
description: >-
  Applies strategic domain-driven design at enterprise scale: classifying core, supporting and
  generic subdomains, drawing bounded contexts, building context maps (partnership,
  customer-supplier, conformist, anticorruption layer, open host service, published language),
  running EventStorming, and aligning team boundaries with Team Topologies and Conway's law. Use
  when the user asks how to split a domain or monolith, where service boundaries go, what a
  bounded context is, how teams should own systems, or wants to run EventStorming.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, ddd, domain-driven design, bounded context, context map, event storming, team topologies, conways law"
---

# Strategic Domain-Driven Design

Large organisations cannot run on one unified model: "customer", "account" or "meter" mean
different things in sales, billing and operations. Strategic DDD divides the problem into
subdomains, gives each model a clear boundary (a bounded context), makes the relationships
between contexts explicit (a context map), and aligns teams with those boundaries. Good
strategic design puts the best people and most modelling effort on the core domain, buys or
reuses the generic parts, and keeps translation explicit wherever models meet.

## When to use

- Deciding service or module boundaries for a new system or a monolith split.
- Untangling a domain where the same terms mean different things to different groups.
- Deciding what to build, buy or outsource (core vs supporting vs generic).
- Mapping how existing systems and teams depend on each other, and where it hurts.
- Planning team structure and ownership around software boundaries.
- Facilitating EventStorming or another collaborative modelling workshop.

## When not to use

- Entities, value objects, aggregates, repositories, domain events inside one context: use
  `architecture-patterns` (tactical DDD).
- Choosing integration mechanics once boundaries are known: use `enterprise-integration-patterns`.
- Designing API resources and versioning: use `api-design`.
- Migrating a legacy system incrementally: use `legacy-modernization` (it uses the boundaries
  this skill produces).
- Building an internal platform for stream-aligned teams: use `platform-engineering`.

## Core principles

1. **Invest where you differentiate.** Classify subdomains: *core* (competitive advantage,
   model deeply, build in-house with your best people), *supporting* (necessary, specific to you,
   build simply or outsource), *generic* (solved problems, buy or use open source).
2. **One model per bounded context.** A bounded context is the boundary within which a model
   and its ubiquitous language are consistent. The same real-world thing can and should be
   modelled differently in different contexts.
3. **Language changes mark boundaries.** When a word changes meaning, or one group stops
   understanding another's terms, you have probably crossed a context boundary. Human culture
   is the dominant factor in drawing boundaries.
4. **Make relationships explicit.** Every integration between contexts has a direction
   (upstream influences downstream) and a pattern (customer-supplier, conformist, ACL, open host
   service...). Draw them on a context map.
5. **Boundaries follow teams, and teams follow boundaries.** Systems mirror the communication
   structure of the organisation (Conway's law). Design team ownership together with context
   boundaries; one team per context, a team can own several closely related contexts.
6. **Boundaries are hypotheses.** Start with the best current understanding, validate with
   real scenarios, and expect to move boundaries as the business and your knowledge change.

## Workflow

### 1. Frame the scope (ask first)

- What business capability or value stream is in scope? What is the business strategy: where
  does the organisation intend to win?
- Who are the domain experts, and can they join workshops?
- What systems and teams exist today? Which are packaged or external?
- What is the pain: slow delivery, coupling, unclear ownership, a monolith that every team
  touches, a failing integration?

### 2. Discover the domain with domain experts

- Run a **Big Picture EventStorming** (10–30 people, one long wall): domain events in past
  tense on a timeline, then hotspots, actors, external systems, and pivotal events.
- Collect the language: record terms that mean different things to different groups.
- Output: a timeline of the business flow, hotspots, candidate pivotal events, and a glossary
  with conflicts marked.
- Guide: [references/event-storming.md](references/event-storming.md).

### 3. Identify and classify subdomains

- Cut the timeline into areas of related capability (pivotal events and swimlanes of actors
  are good seams).
- Classify each as core, supporting or generic. Ask: would a competitor struggle to copy this?
  Does it change often because the business is learning? Can we buy it?
- Optionally plot them on a core domain chart (business differentiation vs model complexity)
  with business and engineering together.
- Output: a subdomain list with type, rationale and build/buy/reuse recommendation.

### 4. Draw bounded contexts

- Propose contexts that align with subdomains where possible; one subdomain may need several
  contexts, and a packaged product may span several subdomains (be explicit about that).
- For each context, write a short card: name, purpose, subdomain type, ubiquitous language,
  key domain events and commands it owns, data it is the source of truth for, owning team.
  Use [assets/bounded-context-card.md](assets/bounded-context-card.md).
- Test boundaries with heuristics in [references/context-mapping.md](references/context-mapping.md#boundary-heuristics).

### 5. Map the relationships

- For every pair of contexts that integrate, record direction (upstream/downstream) and the
  pattern; mark the pain points.
- Draw the context map (diagram as code). Prefer open host service + published language for
  widely consumed upstream contexts, and an anticorruption layer where a downstream core context
  consumes a legacy or external model.
- Reference: [references/context-mapping.md](references/context-mapping.md).

### 6. Align teams

- Assign each context to one stream-aligned team; check the team's cognitive load (number and
  complexity of contexts, on-call scope).
- Identify platform, enabling and complicated-subsystem team needs, and the interaction mode
  between teams (collaboration, X-as-a-service, facilitation).
- Where team structure and desired boundaries conflict, plan an inverse Conway move in small
  steps.
- Reference: [references/team-alignment.md](references/team-alignment.md).

### 7. Validate with scenarios and record decisions

- Walk two or three important business scenarios across the context map: does each step have
  a clear owner? How many contexts does one change touch? Are there synchronous chains?
- Record boundary decisions and their reasons as ADRs (`architecture-governance`).
- Hand off to tactical design (`architecture-patterns`) for each core context, and to
  `enterprise-integration-patterns` for the integrations.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| Subdomain is a source of competitive advantage | Build in-house, rich domain model, strongest team, tactical DDD | That is where modelling effort pays back |
| Subdomain is specific but not differentiating | Simple build (CRUD, transaction script) or outsource | Avoid over-engineering supporting areas |
| Subdomain is a solved problem (identity, payroll, invoicing engine) | Buy SaaS or use open source; integrate via ACL | Your model would not beat the market's |
| Two teams succeed or fail together on a feature | Partnership, joint planning, short-lived | Tight coordination is cheaper than formal contracts while it lasts |
| Upstream team will prioritise your needs | Customer-supplier with negotiated contract and contract tests | Downstream needs enter upstream planning |
| Upstream will not adapt and its model is acceptable | Conformist | Translation cost is not worth it |
| Upstream model is messy, legacy or external, and you are core | Anticorruption layer | Protects your model from corruption |
| Many consumers depend on one upstream | Open host service + published language | One well-documented protocol instead of bespoke integrations |
| Two contexts share a small, stable model maintained jointly | Shared kernel, kept tiny, with joint change process | Shared code is a coupling cost; keep it minimal |
| Integration costs more than it returns | Separate ways | Duplication can be cheaper than coupling |
| One team owns many unrelated contexts | Split ownership or merge contexts | Cognitive load and unclear priorities |
| One context needs several teams | Split the context or find the real seams | Coordination costs grow, model integrity suffers |

## Patterns and anti-patterns

```text
✅ "Customer" in Sales = prospect with pipeline stage; in Billing = account with payment terms;
   in Support = contact with entitlements. Three contexts, three models, mapped by a shared
   customer ID and events.
❌ One enterprise-wide Customer entity with 140 optional fields that every team edits.

✅ Context map: Shipping (core) is downstream of the legacy ERP via an anticorruption layer;
   Invoicing (supporting) conforms to the ERP; Tracking consumes Shipping's published language.
❌ Every service reads the ERP database directly.

✅ Teams: Shipping team owns the Shipping and Routing contexts (closely related);
   a platform team provides messaging and deployment as a service.
❌ Front-end team, back-end team and database team, each touching every context.

✅ Boundary drawn where language changes, validated by walking the "redeliver failed parcel"
   scenario: two contexts, one event.
❌ Boundary drawn per database table, so one business change touches six services.
```

## Checklist

- [ ] Subdomains listed and classified with rationale agreed by business and engineering.
- [ ] Each bounded context has a card: purpose, language, owned events/commands, data owned, team.
- [ ] A glossary records terms whose meaning differs between contexts.
- [ ] Context map shows every integration with direction and pattern.
- [ ] Every downstream core context consuming a legacy/external model uses an ACL or has an ADR
      explaining why not.
- [ ] No two contexts write the same data; each piece of data has one source of truth.
- [ ] Each context has exactly one owning team; team cognitive load reviewed.
- [ ] Key business scenarios walked through the map; changes touch few contexts.
- [ ] Shared kernels are small, explicit and have a joint change process.
- [ ] Boundary decisions recorded as ADRs with a revisit trigger.

## Sharp edges

- **Entity services** — symptom: services named Customer, Product, Order that every change
  touches. Cause: boundaries by noun/table, not by capability and language. Fix: redraw around
  capabilities and business events.
- **Enterprise canonical model** — symptom: a central model team blocks every change; fields
  mean different things to different users. Fix: per-context models, published languages at
  boundaries, translation.
- **Treating everything as core** — symptom: heavy DDD in invoicing and user management, slow
  delivery everywhere. Fix: classify honestly; buy generic, keep supporting simple.
- **Ignoring Conway's law** — symptom: the architecture drifts back to the org chart. Fix: change
  team ownership with the boundaries, in small steps.
- **Conformist by accident** — symptom: a vendor's or legacy system's terms appear throughout
  your core code. Fix: introduce an ACL at the seam; translate once.
- **Shared kernel creep** — symptom: a "common" library that all contexts depend on keeps growing.
  Fix: shrink it to stable value types; move the rest into owning contexts.
- **Workshops without domain experts** — symptom: EventStorming wall full of technical events
  ("RowUpdated"). Fix: reschedule with the people who do the work.
- **Boundaries set once and frozen** — symptom: contexts that no longer match the business.
  Fix: revisit the map when strategy, products or teams change.

## Related skills

- `architecture-patterns` — tactical DDD inside a context (aggregates, entities, value objects).
- `enterprise-integration-patterns` — mechanics of integrating contexts (events, ACL, sagas).
- `architecture-governance` — recording boundary decisions as ADRs; C4 landscape diagrams.
- `legacy-modernization` — strangler fig migration along context boundaries.
- `platform-engineering` — platform teams and X-as-a-service interactions.
- `api-design` — open host service contracts.
- `data-platform-architecture` — data ownership by domain in analytical platforms.

## Reference files

| File | Read it when |
|------|--------------|
| [references/context-mapping.md](references/context-mapping.md) | Choosing relationship patterns, drawing a context map, testing boundaries |
| [references/event-storming.md](references/event-storming.md) | Planning or facilitating an EventStorming workshop |
| [references/team-alignment.md](references/team-alignment.md) | Aligning teams with contexts using Team Topologies and Conway's law |
| [assets/bounded-context-card.md](assets/bounded-context-card.md) | Documenting a bounded context |

## Sources

- [Using domain analysis to model microservices (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/microservices/model/domain-analysis) — subdomain types, bounded contexts, context map, ubiquitous language, drone delivery example.
- [BoundedContext (Martin Fowler)](https://martinfowler.com/bliki/BoundedContext.html) — polysemy, context maps, human culture as the dominant boundary factor.
- [Conway's Law (Martin Fowler)](https://martinfowler.com/bliki/ConwaysLaw.html) — inverse Conway maneuver, avoiding layer-based teams.
- [DDD strategic patterns (The Open Group, Open Agile Architecture)](https://pubs.opengroup.org/architecture/o-aa-standard/DDD-strategic-patterns.html) — context map pattern definitions, upstream/downstream.
- [Anti-Corruption Layer pattern (Azure Architecture Center)](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer) — ACL design considerations.
- [Team Topologies key concepts](https://teamtopologies.com/key-concepts) — team types, interaction modes, cognitive load.
- [EventStorming](https://www.eventstorming.com/) — workshop purpose and styles.
- [DDD Crew EventStorming glossary and cheat sheet](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet) — levels and notation.
- [DDD Crew core domain charts](https://github.com/ddd-crew/core-domain-charts) — plotting subdomains by differentiation and complexity.
- [DDD Crew on GitHub](https://github.com/ddd-crew) — bounded context canvas and context mapping resources.
