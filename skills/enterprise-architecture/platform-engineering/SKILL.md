---
name: platform-engineering
description: >-
  Designs internal developer platforms the way the CNCF platforms white paper and
  Microsoft's platform engineering guide describe them: platform as a product, golden
  paths, self-service with guardrails, developer portals, API governance at scale and
  measuring platform success with DORA and satisfaction metrics. Use when the user
  mentions platform engineering, an internal developer platform (IDP), golden or paved
  paths, Backstage, a developer portal, a platform team, self-service infrastructure,
  API Management or API Center governance, or DORA metrics.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, platform-engineering, internal-developer-platform, golden-paths, developer-portal, backstage, api-governance, dora, developer-experience"
---

# Platform Engineering

An internal developer platform is a layer of self-service capabilities, templates,
interfaces and documentation that lets product teams ship securely without becoming
infrastructure experts. Platform engineering is the practice of building it as a
product, with developers as customers. Good looks like this: the most common journeys
(new service, new environment, new API, new database) take minutes through a supported
path; that path is secure and compliant by default; teams may step off it and own the
consequences; and the platform team measures adoption, satisfaction and delivery
outcomes rather than the number of tools it runs.

## When to use

- Starting, scoping or rescuing a platform team or internal developer platform.
- Designing golden paths, service templates, environment self-service or a developer portal.
- Setting API governance across many teams: inventory, style guides, gateways, ownership.
- Choosing what to measure for a platform and how to report it.
- Mapping platform capabilities onto Azure (API Management, API Center, Azure Policy, IaC registries).

## When not to use

- Designing one team's CI/CD pipeline: use `devops-cicd`.
- Designing one API's resources and versioning: use `api-design`.
- Azure subscription and management group foundations: use `azure-landing-zones`.
- Writing Bicep modules themselves: use `azure-iac-bicep`.
- Enterprise-wide architecture standards and review boards: use `architecture-governance`.

## Core principles

1. **Platform as a product.** Developers are customers. Do user research, keep a roadmap,
   market the platform and measure satisfaction. Mandates without value breed shadow IT.
2. **Reduce cognitive load, do not hide control.** Encapsulate infrastructure, security
   and networking detail in the platform; give clear feedback when something fails.
3. **Golden paths, not golden cages.** Supported, opinionated paths for common journeys.
   Teams can deviate; whoever deviates owns the "sharp knives" (Microsoft guide).
4. **Self-service with guardrails.** Requests are fulfilled automatically; guardrails
   (policy as code, templates, least-privilege identities) make the safe way the easy way.
5. **Thinnest viable platform.** Start with the most common painful workflow over managed
   services; grow by demand. Avoid a big-bang launch.
6. **Everything as code, reviewed in Git.** Templates, infrastructure, policy, team
   membership and API definitions change through pull requests, which also gives an audit trail.
7. **Optional and composable.** Teams adopt the parts they need (CNCF attribute).
8. **Measure outcomes with a balanced set.** Delivery (DORA), satisfaction, adoption and
   task success together; never one number as a target.

## Workflow

1. **Discover the users and their friction.** Ask or find out:
   - Which teams will use the platform (app developers, data scientists, ML engineers)?
   - What are the five most frequent journeys and how long do they take today (new repo
     to first deploy, new environment, access to a database, publishing an API)?
   - Where do teams wait on tickets? Which steps fail most?
   - What is mandated (security baselines, regulated environments, cloud provider)?
2. **Assess current state** against Microsoft's Platform Engineering Capability Model
   (investment, adoption, governance, provisioning and management, interfaces,
   measurement and feedback). Pick two or three capabilities to advance, not all six.
3. **Define the platform product.** Write a charter with users, problems, non-goals,
   success measures and ownership. Use [assets/platform-product-charter.md](assets/platform-product-charter.md).
4. **Design the first golden path** end to end for one journey: start-right template
   (code, pipeline, IaC, policy, observability, docs), self-service trigger (portal, CLI
   or pull request), guardrails and feedback. See
   [references/golden-paths-and-self-service.md](references/golden-paths-and-self-service.md).
5. **Choose interfaces** by user: portal for discovery and catalog, CLI and APIs for
   automation, pull requests for auditable change, IDE extensions where developers work.
6. **Set API governance** if the platform serves many APIs: inventory, ownership,
   style guide linting in CI, runtime gateway policies, lifecycle and deprecation. See
   [references/api-governance.md](references/api-governance.md).
7. **Define measures and baseline them** before launch: DORA metrics per service,
   satisfaction survey, adoption and retention, journey time. See
   [references/measuring-platform-success.md](references/measuring-platform-success.md).
8. **Plan adoption:** pilot with one or two partner teams, then run "get right" campaigns
   with existing services, with two-way feedback.
9. **Produce:** charter, capability map with current and target levels, golden path
   design, guardrail list, interface decisions, metrics plan and a 3-to-6-month roadmap.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| Fewer than a handful of teams, little repeated work | Shared templates and docs, no dedicated platform team | A platform team's overhead needs repeated demand to pay off |
| Many teams repeat the same setup and wait on tickets | A platform team with a product owner, starting with that journey | Removing ticket queues is the clearest early value |
| Teams want different stacks | Constellation approach: a few paved paths, deviation allowed with ownership | Consolidation by mandate drives workarounds |
| Strong regulatory baseline | Guardrails as policy as code in the paths, evaluated in CI and at deploy | Compliance by default beats compliance by review |
| Need discovery of services, owners and docs | A developer portal backed by a software catalog (for example Backstage) | Catalog plus docs as code answers "who owns this?" |
| Mostly automation users | API and CLI first, portal later | Portals cost a lot to build; pipelines need APIs |
| Change must be auditable | Pull-request-driven self-service (everything as code) | Reviews, branch protection and CODEOWNERS give the record |
| Many APIs across teams | Design-time inventory and linting plus a runtime gateway with federated workspaces | Separates standards and discovery from runtime enforcement |
| Leadership asks "is the platform working?" | Balanced scorecard: DORA, satisfaction, adoption, journey time | DORA warns that one metric as a goal gets gamed |

## Patterns and anti-patterns

```text
✅ "New service" golden path: portal form → template repo with pipeline, Bicep module
   references, policy checks, OpenTelemetry setup and catalog-info.yaml → first deploy
   to a dev environment in under an hour, with no ticket.
❌ "Ticket-ops": a form that opens a ticket for the platform team to do it by hand.
```

```text
✅ Thinnest viable platform: wrap managed services (managed Kubernetes, managed
   databases, hosted CI) with templates and policy.
❌ Building and operating your own everything before the first team is onboarded.
```

```text
✅ Template references versioned central modules, so a fix reaches existing services
   through a "stay right" update.
❌ Copy-paste templates: every service forks the template on day one and never updates.
```

```text
✅ Report change lead time and deployment frequency per service, trend over time.
❌ Rank teams by deployment frequency and set it as a target.
```

## Azure mapping (after the vendor-neutral design)

| Capability (CNCF list) | Azure options | Notes |
|------------------------|---------------|-------|
| Golden path templates, IaC building blocks | Bicep or Terraform module registries, Azure Container Registry, template repositories | Centralize modules; reference, do not copy |
| Guardrails | Azure Policy (policy as code), management groups, RBAC | See `threat-modeling-compliance` for policy-as-code workflow |
| Environments on demand | Pipelines plus IaC templates from central module registries | Azure Deployment Environments retires on 22 February 2027 per its overview page; do not start new designs on it |
| Developer environments | Dev Containers, GitHub Codespaces, Microsoft Dev Box | Cuts "works on my machine" and onboarding time |
| API runtime governance | Azure API Management (gateway, products, policies, workspaces, self-hosted gateway) | Workspaces let decentralized teams own APIs while a central team runs the service |
| API inventory and design-time governance | Azure API Center (inventory, metadata, Spectral-based linting) | Link API Management instances to sync APIs |
| Portal and catalog | Backstage (CNCF incubating) or a portal of your choice | Keep the catalog source in repositories |

## Checklist

- [ ] The platform has a named product owner, a charter and a public roadmap.
- [ ] User research identified the top journeys; the first golden path targets the most frequent painful one.
- [ ] Every golden path is self-service with no manual ticket in the happy path.
- [ ] Templates include pipeline, IaC, policy, observability, docs and catalog metadata.
- [ ] Templates reference versioned central modules so fixes propagate.
- [ ] Guardrails are policy as code, evaluated in CI and at deployment, with clear failure messages.
- [ ] Developers do not hold standing production credentials; pipelines use managed identities.
- [ ] Deviation from a path is allowed and the ownership consequence is written down.
- [ ] Every service and API in the catalog has an owner, lifecycle stage and docs.
- [ ] API definitions are linted against the style guide in CI; breaking changes are detected.
- [ ] DORA metrics are collected per service and reported as trends, not team rankings.
- [ ] Satisfaction and adoption are measured at least quarterly.
- [ ] The platform team's own on-call, SLOs and change process are defined.

## Sharp edges

- **Build it and they will come.** Symptom: polished portal, low adoption. Cause: no user
  research. Fix: interview users, start with their worst journey, ship small and iterate.
- **Ivory tower.** Symptom: teams route around the platform (shadow IT). Cause: rigid
  central standards imposed without value. Fix: paved paths that are easier than the
  alternative; an exception path with ownership.
- **Golden cage.** Symptom: one template for every workload; data and ML teams excluded.
  Fix: composable capabilities and a few paths per user group.
- **Platform J-curve.** DORA reports that platforms can lower throughput and change
  stability if not carefully managed, with gains, a dip, then recovery as the platform
  matures. Fix: set expectations, watch the metrics through the dip, and prioritize clear
  feedback on task outcomes.
- **Metrics as targets.** Symptom: deployment counts inflate with no value. Cause:
  Goodhart's law. Fix: use the five DORA metrics together with satisfaction, per service,
  and discuss trends in retrospectives.
- **Retiring products under your path.** A managed service the path depends on can be
  retired (for example Azure Deployment Environments on 22 February 2027). Keep the path
  interface stable and swap the implementation behind it.
- **Platform team overload.** Cognitive load on the platform team grows with users and
  teams. Fix: build on managed services, use open source for docs and templates, staff
  for the domain and customer base (CNCF).

## Related skills

- `devops-cicd` — pipeline design inside a golden path.
- `azure-landing-zones` — subscription and policy foundations the platform sits on.
- `azure-iac-bicep` — writing the modules templates reference.
- `api-design` — design rules the API style guide encodes.
- `architecture-governance` — standards, decision records and review boards.
- `data-platform-architecture` — the self-serve data platform variant of this practice.
- `monitoring-logging` and `azure-observability` — observability built into templates.
- `software-lifecycle` — service lifecycle, ownership and retirement.

## Reference files

| File | Read it when |
|------|--------------|
| [references/golden-paths-and-self-service.md](references/golden-paths-and-self-service.md) | Designing templates, start/stay/get right, guardrails, everything as code, portals |
| [references/api-governance.md](references/api-governance.md) | Governing many APIs: inventory, style guides, gateways, lifecycle |
| [references/measuring-platform-success.md](references/measuring-platform-success.md) | Choosing metrics, building the scorecard, avoiding metric pitfalls |
| [assets/platform-product-charter.md](assets/platform-product-charter.md) | Writing the platform charter |
| [assets/catalog-info.yaml](assets/catalog-info.yaml) | Adding a service and its API to a Backstage catalog |
| [assets/api-style-guide.spectral.yaml](assets/api-style-guide.spectral.yaml) | Starting an API style guide for linting |

## Sources

- [CNCF Platforms White Paper — CNCF TAG App Delivery](https://tag-app-delivery.cncf.io/whitepapers/platforms/) — definition, goals, attributes, capability domains, measurement, challenges.
- [What is platform engineering? — Microsoft Learn](https://learn.microsoft.com/en-us/platform-engineering/what-is-platform-engineering) — definition, paved paths, product mindset, thinnest viable platform.
- [Start your platform engineering journey — Microsoft Learn](https://learn.microsoft.com/en-us/platform-engineering/journey) — Capability Model and implementation steps.
- [Apply software engineering systems — Microsoft Learn](https://learn.microsoft.com/en-us/platform-engineering/engineering-systems) — start/stay/get right, everything as code, policy as code, teams as code.
- [DORA's software delivery performance metrics — dora.dev](https://dora.dev/guides/dora-metrics/) — the five metrics and pitfalls.
- [Platform engineering capability — dora.dev](https://dora.dev/capabilities/platform-engineering/) — research findings, J-curve, measurement and pitfalls.
- [Azure API Management key concepts — Microsoft Learn](https://learn.microsoft.com/en-us/azure/api-management/api-management-key-concepts) — gateway, products, policies, workspaces.
- [Azure API Center overview — Microsoft Learn](https://learn.microsoft.com/en-us/azure/api-center/overview) — design-time inventory and governance.
- [Managed API linting and analysis — Azure API Center](https://learn.microsoft.com/en-us/azure/api-center/enable-managed-api-analysis-linting) — Spectral rulesets.
- [What is Azure Deployment Environments? — Microsoft Learn](https://learn.microsoft.com/en-us/azure/deployment-environments/overview-what-is-azure-deployment-environments) — concepts and retirement date.
- [What is Backstage? — backstage.io](https://backstage.io/docs/overview/what-is-backstage/) and [Descriptor format](https://backstage.io/docs/features/software-catalog/descriptor-format) — catalog, templates, TechDocs, entity YAML.
