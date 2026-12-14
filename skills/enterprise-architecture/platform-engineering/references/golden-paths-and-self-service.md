# Golden paths and self-service

Deep reference for the `platform-engineering` skill. Based on the CNCF platforms white
paper and Microsoft's platform engineering guide.

## Vocabulary

| Term | Meaning |
|------|---------|
| Paved path / golden path | A supported, centrally maintained route to production for a common journey. Fully paved (golden) when it covers everything a team needs; partially paved otherwise |
| Start right | New work begins on a paved path from a template |
| Stay right | Work keeps up with best practices as they evolve, through referenced building blocks rather than copies |
| Get right | Campaigns that move existing applications onto a paved path |
| Constellation approach | Several supported tools within defined paths; teams that deviate manage their own tools and compliance |
| Consolidation approach | Moving teams onto one standard toolset over time |
| Everything as code (EaC) | Configuration, provisioning and workflows as files in Git, changed by pull request |
| Policy as code | Security and infrastructure policies as versioned files enforced by tooling |
| Teams as code | Team membership and entitlements as files, synced to identity provider groups |

## CNCF capability domains

Use these to build a capability map with current and target maturity per domain:

1. Web portals
2. APIs and CLIs
3. Golden path templates and docs
4. Build and test automation
5. Delivery and verification automation
6. Development environments
7. Observability
8. Infrastructure services
9. Data services
10. Messaging and events
11. Identity and secrets
12. Security services
13. Artifact storage

The platform does not need to build these. It provides a consistent way to acquire and
use them, often as a thin layer over managed services or other internal teams.

## Anatomy of a start-right template

Microsoft's guide lists what a template should cover. Treat it as a checklist:

- Sample code and project structure
- Build and deploy scripts
- CI/CD workflows
- Infrastructure as code that references central modules
- Security and policy assets (policy checks, dependency scanning, secret scanning)
- Observability setup (logs, metrics, traces)
- Coding environment setup (dev container or equivalent)
- Test configuration
- Collaboration tool setup (repository settings, CODEOWNERS)
- Catalog metadata (for example a Backstage `catalog-info.yaml`)

## Designing one golden path

1. **Pick the journey** with the highest frequency times pain (for example "new HTTP
   service to production").
2. **Map today's steps** and waits with a real team. Note every ticket and manual approval.
3. **Decide the trigger:** portal form, CLI command, or pull request to a request repo.
4. **Automate fulfilment:** template instantiation, repository creation, pipeline,
   environment provisioning with IaC, identity and secret wiring with managed identities.
5. **Embed guardrails:** policy checks in CI and at deploy time, approved base images,
   allowed regions and SKUs, required tags, network patterns.
6. **Give feedback:** clear error messages that say what failed, why and how to fix it.
   DORA found clear feedback on task outcomes to be the platform capability most tied to
   a positive user experience.
7. **Document it as code:** docs live in the template repository and publish to the portal.
8. **Measure the journey:** time from trigger to first successful deployment; failure
   rate of the path itself.

## Guardrails: preventive, detective, corrective

| Kind | Example | Where it runs |
|------|---------|---------------|
| Preventive | Deny resources in non-approved regions; block unapproved components in pipelines | Policy engine at deploy time; pipeline gate |
| Detective | Audit-mode policy; dependency vulnerability scan; drift detection | Continuous evaluation, scheduled jobs |
| Corrective | Auto-remediation (for example policies that add missing diagnostic settings) | Policy remediation tasks, bots that open pull requests |

Start new guardrails in audit mode, fix false positives, then enforce, one environment
at a time.

## Keeping secrets away from developers

- Developers request changes through pull requests or preconfigured environments; the
  pipeline's identity holds the permissions.
- Use workload or managed identities instead of stored credentials.
- Parameterized manual workflows (for example `workflow_dispatch` or pipeline APIs) run
  under a system identity; confirm CI/CD logs and retention meet audit needs.

## Interfaces

| Interface | Best for | Caution |
|-----------|----------|---------|
| Developer portal | Discovery, catalog, docs, scorecards, simple forms | Expensive to build; do not make it the only way in |
| CLI | Developers and scripts | Version it and keep it backward compatible |
| API | Pipelines and other platforms | Treat as a public API with versioning (`api-design`) |
| Pull request to a config repo | Auditable change, everything as code | Needs fast automated validation or it becomes a queue |
| IDE extension | In-flow tasks | Keep thin; call the same APIs |

## Developer portal with Backstage

Backstage is an open-source framework for developer portals (CNCF incubating project).
Core features:

- **Software Catalog** of services, libraries, data pipelines, websites and ML models.
- **Software Templates** to create projects aligned with organizational practices.
- **TechDocs** for docs-like-code technical documentation.
- **Plugins** to extend the portal.

Catalog entities are YAML files kept in each repository. Required fields include
`spec.type`, `spec.lifecycle` and `spec.owner` for components, and `spec.owner` for APIs.
See [../assets/catalog-info.yaml](../assets/catalog-info.yaml) for a starter.

## Adoption

- Encourage, do not mandate. A quote from Microsoft's guide: teams "can change whatever
  you want, but this becomes your responsibility. You own the changes – you own the sharp
  knives."
- Run get-right campaigns with two-way communication; feed what teams learn back into
  the paths.
- Prioritize automation of frequent, high-effort or error-prone processes, starting with
  lower-risk ones.
- Secure leadership support by showing impact on value streams, not infrastructure cost
  alone (CNCF).
