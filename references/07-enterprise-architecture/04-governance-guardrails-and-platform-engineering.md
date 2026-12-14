---
title: Governance, Guardrails and Platform Engineering
folder: 07-enterprise-architecture
order: 4
sources_verified: 2026-12-14
---

# Governance, Guardrails and Platform Engineering

Replace approval gates with automated guardrails and a paved road: policy that runs in the pipeline, infrastructure that is code, and a platform team whose product is a deployable starting point.

> **The principle I use here.** A guardrail is a control that runs, not a document that advises. If it cannot block a merge, it is guidance. See [Governed change, canaries and rollback](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/04-governed-change-canaries-and-rollback.md).

## From gatekeeping to guardrails

The shift is well documented in the cloud adoption frameworks: standards are expressed as policy and enforced by the platform, so a compliant path is also the easy path. A guardrail is a control that fails fast in the developer's own workflow rather than in a review meeting two weeks later.

| Control | Mechanism | Failure mode it prevents |
|---|---|---|
| No public storage buckets | Policy as code, evaluated at deploy | Data exposure |
| Encryption at rest required | Policy with deny effect | Compliance finding at audit |
| Logs shipped to central store | Landing zone default plus policy | No evidence during an incident |
| Approved base images only | Registry allow-list in the pipeline | Unpatched or tampered images |
| Mandatory tags (owner, cost centre, data class) | Policy with deny or auto-remediate | Untraceable spend and data |

Microsoft's cloud adoption framework frames governance as covering key domains, among them security, regulatory compliance, operations, cost management, data management and resource provisioning, with policy-backed controls behind them. The key design decision is which controls are deny, which are audit, and which are auto-remediate; a wall of denies makes teams route around the platform.

## Infrastructure as code and GitOps

- **Infrastructure as code** makes environments reproducible and reviewable. Terraform's documentation covers the workflow; the important discipline is that no production change happens by console edit.
- **GitOps** takes the next step: the desired state lives in a repository and an agent reconciles the cluster or environment to it, so the repository is the audit log of every change. The OpenGitOps project documents the four principles: declarative, versioned and immutable, pulled automatically, continuously reconciled.
- **Kubernetes** is the common substrate for this in containerized estates; its own documentation is the reference for the object model that policy and GitOps operate on.

## The platform as a product

A platform team that ships templates, pipelines, observability defaults and policy gives teams something they can adopt directly; a wiki leaves the work with the team. The practical deliverables below are design judgement drawn from how platform teams are usually staffed, not a documented standard; the cloud adoption framework pages cited here cover governance disciplines and the landing zone, not this list.

1. **Golden path templates**: a new service or workload generated with CI, tests, logging, tracing, health endpoints and policy already wired.
2. **Self-service environments**: preview or ephemeral environments created per pull request.
3. **Default observability**: logs, metrics and traces flowing without the team writing configuration.
4. **A support contract**: who to ask, response time, and a deprecation policy for platform features.

Measure the platform by adoption and by the change in lead time for teams that use it, not by the number of features shipped.

## Exception handling that stays honest

Every guardrail needs an exception path, and every exception needs three fields: owner, reason, expiry. Review exceptions monthly. The register itself is a useful signal: a control with a long exception list is either wrong or unnecessary, and either way it needs a decision.

## What to standardise, and what to leave alone

Standardise what is expensive to change later and cheap to standardise now: identity, network segmentation, logging destination, secret storage, data classification, CI/CD shape, base images. Leave alone what varies with product need: language within reason, framework choice, data store choice within an approved catalogue, internal code structure.

The test: does variation create an incident or an audit finding? Then standardise. Does variation create only a preference mismatch? Then publish guidance and move on.

## Sources

- [Microsoft Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/), Microsoft Learn. Supports: governance disciplines and adoption phases.
- [Landing zone design area](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/landing-zone/), Microsoft Learn. Supports: platform baseline.
- [Azure Policy overview](https://learn.microsoft.com/en-us/azure/governance/policy/overview), Microsoft Learn. Supports: policy effects including deny and audit.
- [Terraform introduction](https://developer.hashicorp.com/terraform/intro), HashiCorp. Supports: infrastructure-as-code workflow.
- [OpenGitOps principles](https://opengitops.dev/). Supports: GitOps definition.
- [Kubernetes concepts](https://kubernetes.io/docs/concepts/), CNCF. Supports: the object model policy operates on.
- [AWS Cloud Adoption Framework](https://aws.amazon.com/cloud-adoption-framework/), AWS. Supports: the adoption framework's perspectives and governance guidance.
## Related

- [01-enterprise-architecture-practice-and-frameworks.md](01-enterprise-architecture-practice-and-frameworks.md)
- [../02-clean-code/05-engineering-workflow-and-delivery-hygiene.md](../02-clean-code/05-engineering-workflow-and-delivery-hygiene.md)
- [../12-security-and-zero-trust/04-supply-chain-secrets-and-secure-delivery.md](../12-security-and-zero-trust/04-supply-chain-secrets-and-secure-delivery.md)

## Related skills

- [`platform-engineering`](../../skills/enterprise-architecture/platform-engineering/SKILL.md)
- [`architecture-governance`](../../skills/enterprise-architecture/architecture-governance/SKILL.md)
- [`azure-landing-zones`](../../skills/cloud/microsoft/azure/azure-landing-zones/SKILL.md)
- [`threat-modeling-compliance`](../../skills/enterprise-architecture/threat-modeling-compliance/SKILL.md)
