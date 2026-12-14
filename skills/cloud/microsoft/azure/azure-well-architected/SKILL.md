---
name: azure-well-architected
description: >-
  Applies the Azure Well-Architected Framework to a workload: the five pillars, their design
  principles and checklists, cross-pillar trade-offs, Well-Architected Review assessments and
  turning findings into a prioritized backlog. Use when the user asks for a Well-Architected
  review, WAF assessment, architecture review on Azure, pillar checklist, reliability or cost
  review, Azure Advisor findings, or "is this design production-ready on Azure".
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, well-architected, waf, architecture-review, reliability, security, cost-optimization, operational-excellence, performance-efficiency"
---

# Azure Well-Architected Framework

The Azure Well-Architected Framework (WAF) is Microsoft's design framework for improving the
quality of a **workload**: a set of Azure resources, code, data and infrastructure that together
deliver a business outcome. It is organized into five pillars, each with design principles, a
design review checklist, recommendation guides, trade-offs and a maturity model. A good review
produces a short list of evidence-backed findings, each tied to a checklist code (for example
`RE:04`), a business risk, a recommended change and an owner, and it says which trade-offs the
team is accepting on purpose.

## When to use

- Reviewing an existing or proposed Azure architecture for production readiness.
- Running or preparing for an Azure Well-Architected Review (the questionnaire on Microsoft Learn)
  or an assessment started from Azure Advisor.
- Prioritizing improvements across reliability, security, cost, operations and performance.
- Explaining a trade-off ("multi-region costs more; is it worth it?") in Microsoft's terms.
- Picking the right Well-Architected service guide for a component (App Service, AKS, Cosmos DB…).

## When not to use

- Designing the subscription, management group and policy foundation: use `azure-landing-zones`.
- Choosing a compute platform in depth: use `azure-app-hosting`.
- Choosing or tuning a database: use `azure-data-services`.
- Identity, secrets and network isolation details: use `azure-identity-security`.
- Workloads with near-zero downtime targets: start here, then use `mission-critical-architecture`.
- Cloud-agnostic reliability practice (SLOs, incident response): use `reliability-engineering`.

## Core principles

1. **Review the workload, not the subscription.** Scope the review to one workload and its user and
   system flows. Platform concerns belong to the landing zone review.
2. **Business requirements set the bar.** Reliability, recovery and performance targets come from
   the business (RE:04, PE:01). Without targets you cannot say whether a design is good enough.
3. **Every pillar trades against the others.** Microsoft documents trade-offs per pillar. Name the
   trade-off and record the decision instead of maximizing one pillar.
4. **Prioritize by flow criticality.** Spend reliability and performance effort on the critical
   flows first (RE:02, PE:09, CO:09).
5. **Iterate.** Microsoft recommends assessing at design time for greenfield work and as part of a
   continuous improvement cycle for brownfield work, with milestones to track progress.

## The five pillars at a glance

| Pillar | Goal | Design principles (Microsoft's names) | Checklist |
|--------|------|----------------------------------------|-----------|
| Reliability | Resilient, available, recoverable | Design for business requirements; Design for resilience; Design for recovery; Design for operations; Keep it simple | RE:01–RE:10 |
| Security | Confidentiality, integrity, availability | Plan your security readiness; Design to protect confidentiality; Design to protect integrity; Design to protect availability; Sustain and evolve your security posture | SE:01–SE:12 |
| Cost Optimization | Return on investment | Develop cost-management discipline; Design with a cost-efficiency mindset; Design for usage optimization; Design for rate optimization; Monitor and optimize over time | CO:01–CO:14 |
| Operational Excellence | Responsible development and operations | Embrace DevOps culture; Establish development standards; Evolve operations with observability; Automate for efficiency; Adopt safe deployment practices | OE:01–OE:11 |
| Performance Efficiency | Meet targets within acceptable time | Negotiate realistic performance targets; Design to meet capacity requirements; Achieve and sustain performance; Optimize for long-term improvement | PE:01–PE:12 |

The per-pillar checklists, paraphrased with links, are in the reference files below.

## Workflow

### 1. Frame the review (ask before you judge)

Ask the user for, or extract from the material provided:

- **Workload and scope:** what it does, which subscriptions/resource groups, what is out of scope.
- **Critical flows:** the user and system flows that matter most, and their criticality.
- **Targets:** availability (SLO), RTO and RPO, latency or throughput targets, budget.
- **Constraints:** compliance regimes, data residency, team skills, deadlines.
- **Evidence:** architecture diagram, IaC (Bicep/Terraform), Azure Advisor recommendations,
  Defender for Cloud secure score, monitoring dashboards, incident history, cost reports.
- **Review type:** a quick design review (Claude reads and comments), a full Well-Architected Review
  on Microsoft Learn, or an assessment started from Azure Advisor.

If targets are missing, record "no reliability/recovery targets" as the first finding (RE:04)
rather than inventing numbers.

### 2. Inventory the design

List components per flow: entry point (Front Door, Application Gateway, API Management), compute,
data stores, messaging, identity, networking, observability and CI/CD. For each component, note
SKU/tier, region(s), zone configuration, scaling settings, identity type and network exposure.
Open the matching **service guide** for each major component (see Decision guide).

### 3. Walk the pillar checklists

For each pillar, go through the checklist codes in the reference file and mark each item:

| Status | Meaning |
|--------|---------|
| Met | Evidence shows the practice is in place |
| Partial | Some evidence, gaps remain |
| Not met | Evidence shows it is missing |
| Unknown | No evidence either way: ask, do not assume |
| Not applicable | Explain why |

Cite evidence for every Met/Not met (file and line in IaC, a portal setting, a document).

### 4. Analyze trade-offs

For every recommendation, check the "Trade-offs" section of the relevant reference file and state
the cost to other pillars. Example: adding a secondary region (RE:05, RE:09) increases cost
(CO:07–CO:09), operational complexity and write latency. Let the business decide; record the
decision.

### 5. Prioritize and produce the backlog

Score each finding (see Decision guide) and write it into the report template in
[assets/review-report-template.md](assets/review-report-template.md). Each backlog item needs:
checklist code, finding, evidence, risk, recommendation, trade-off, effort, priority, owner.

Microsoft's process for formal assessments:
1. Complete the **Core Well-Architected Review** (about 60 questions) rather than only a
   technology-specific assessment.
2. Optionally connect Azure Advisor for the subscription or resource group that holds most of
   the workload, so its recommendations appear in the results.
3. On the guidance page, **Export to CSV**, then import into the team backlog. Microsoft's
   WellArchitected-Tools repo has sample scripts for Azure DevOps and GitHub.
4. Prioritize using the team's normal process, judging **applicability** and **trade-offs**.
   Assign, postpone or dismiss each item, with a reason.
5. Re-run the assessment and save **milestones** to measure progress. The workload's share of the
   Advisor score should also improve as recommendations are resolved.

### 6. Hand off

Point each remaining area to the right skill (landing zone, identity, data, hosting, mission
critical) and set the date of the next review.

## Decision guide

### Prioritizing findings

| If the finding… | Prioritize as… | Because… |
|-----------------|----------------|----------|
| Exposes data or credentials, or allows unauthenticated access (SE:05, SE:06, SE:09) | P1 – fix now | Breach impact is unbounded and often irreversible |
| Means a critical flow has a single point of failure or no tested recovery (RE:05, RE:09) | P1 | Directly threatens availability targets |
| Means there are no targets, health model or alerting (RE:04, RE:10, OE:07) | P1–P2 | You cannot detect or measure failure |
| Is manual, unrepeatable deployment (OE:05, OE:06, OE:11) | P2 | Main source of change-induced outages |
| Is waste with no reliability impact (CO:07, CO:08) | P2–P3 | Recoverable cost, low risk to fix |
| Is a performance tuning item without a breached target (PE:07, PE:12) | P3 | Optimize once targets are measured |

### Which assessment to run

| If you need… | Use… | Notes |
|--------------|------|-------|
| A full baseline across all pillars | Azure Well-Architected Review, Core | About 60 questions; sign in to save milestones |
| Findings tied to a subscription in the portal | Advisor > Assessments (preview) | Needs Reader to view, Contributor to create; guest accounts not supported |
| Mission-critical workload | "Mission Critical – Well-Architected Review" | Also see `mission-critical-architecture` |
| AI, SaaS, data or other workload types | The matching workload assessment, in addition to Core | Browse Microsoft Assessments |
| Configuration-level advice on live resources | Azure Advisor recommendations | Complements, does not replace, the review |

### Which service guide to open

| Component | Service guide |
|-----------|---------------|
| App Service, Functions, AKS, VMs, Service Fabric | Compute guides under `well-architected/service-guides/` |
| Azure SQL Database, Cosmos DB, PostgreSQL, MySQL, Azure Managed Redis | Data guides |
| Virtual Network, Front Door, Application Gateway, Firewall, Load Balancer, Traffic Manager, ExpressRoute | Networking guides |
| Blob Storage, Azure Files, Disk Storage, NetApp Files | Storage guides |
| API Management, Event Grid, Service Bus, Event Hubs | Integration guides |

## Patterns and anti-patterns

```text
✅ Finding: "RE:04 Not met. No RTO/RPO defined for checkout flow. Evidence: none in design doc.
   Risk: DR design cannot be validated. Recommendation: agree RTO/RPO with product owner,
   then revisit RE:09. Trade-off: none. Priority: P1. Owner: workload lead."
❌ Finding: "Reliability could be improved." (no code, evidence, risk or owner)
```

```text
✅ Recommend zone redundancy for the production App Service plan and record that the platform
   enforces a minimum of two instances (cost trade-off accepted for RE:05).
❌ Recommend "multi-region active-active for everything" without targets that require it
   (violates "Keep it simple" and CO:09 flow-cost alignment).
```

```text
✅ Score unknowns as Unknown and ask: "Is the Key Vault reachable from the public internet?"
❌ Mark items Met because the service "usually" has the feature on by default.
```

## Checklist

- [ ] Workload scope, critical flows and their criticality are written down
- [ ] Reliability, recovery and performance targets exist or their absence is finding #1
- [ ] All five pillars were walked; each item has a status and evidence
- [ ] Each major component was checked against its Well-Architected service guide
- [ ] Every recommendation states its trade-off against the other pillars
- [ ] Findings are prioritized (P1–P3) with an owner and effort estimate
- [ ] Findings are in the team backlog, not only in a document
- [ ] Azure Advisor and Defender for Cloud recommendations were reviewed and reconciled
- [ ] A milestone or date is set for the next review

## Sharp edges

- **Treating the checklist as a compliance tick-box** — symptom: 100% "Met" but outages continue.
  Cause: no evidence required. Fix: require evidence per item; test recovery (RE:08, RE:09).
- **Skipping questions in the assessment** — symptom: no recommendations returned. Cause: jumping
  to "View guidance" early. Fix: answer every question in the pillar you are assessing.
- **Wrong Advisor scope** — symptom: CSV full of irrelevant Advisor items. Cause: the assessment can
  link one subscription or resource group only. Fix: pick the scope holding most of the workload.
- **Expecting assessment results in the Advisor score** — Advisor-started assessment
  recommendations do not yet affect the Advisor score (preview behavior).
- **Reviewing all five pillars in one sitting with one person** — Microsoft suggests involving
  several experts and optionally staggering pillars, for example one per month.
- **Using outdated checklist codes** — the checklists change (for example, Operational Excellence
  currently has OE:01–OE:11). Quote codes from the live page.

## Related skills

- `azure-landing-zones` — platform foundation the workload lands in.
- `azure-app-hosting`, `azure-data-services`, `azure-identity-security` — pillar guidance applied to
  specific services.
- `azure-observability` — health models and monitoring for RE:10, OE:07, PE:04.
- `azure-iac-bicep` — implementing OE:05 with Bicep.
- `mission-critical-architecture`, `health-modeling` — when targets approach 99.99% or higher.
- `reliability-engineering`, `security-practices`, `performance-optimization` — vendor-neutral depth.
- `architecture-governance` — running reviews across many workloads.

## Reference files

| File | Read it when |
|------|--------------|
| [references/reliability.md](references/reliability.md) | Walking RE:01–RE:10 or discussing reliability trade-offs |
| [references/security.md](references/security.md) | Walking SE:01–SE:12 or discussing security trade-offs |
| [references/cost-optimization.md](references/cost-optimization.md) | Walking CO:01–CO:14 |
| [references/operational-excellence.md](references/operational-excellence.md) | Walking OE:01–OE:11 |
| [references/performance-efficiency.md](references/performance-efficiency.md) | Walking PE:01–PE:12 |
| [assets/review-report-template.md](assets/review-report-template.md) | Writing up the review and backlog |

## Sources

- [What is the Azure Well-Architected Framework?](https://learn.microsoft.com/azure/well-architected/what-is-well-architected-framework) — framework components, learning path, assessment.
- [Well-Architected Framework pillars](https://learn.microsoft.com/azure/well-architected/pillars) — pillar summaries.
- [Reliability design principles](https://learn.microsoft.com/azure/well-architected/reliability/principles), [Security](https://learn.microsoft.com/azure/well-architected/security/principles), [Cost Optimization](https://learn.microsoft.com/azure/well-architected/cost-optimization/principles), [Operational Excellence](https://learn.microsoft.com/azure/well-architected/operational-excellence/principles), [Performance Efficiency](https://learn.microsoft.com/azure/well-architected/performance-efficiency/principles) — principle names.
- [Complete an Azure Well-Architected Review assessment](https://learn.microsoft.com/azure/well-architected/design-guides/implementing-recommendations) — CSV export, backlog, milestones, Advisor integration.
- [Use Azure WAF assessments (Azure Advisor)](https://learn.microsoft.com/azure/advisor/advisor-assessments) — Advisor assessments, roles, limitations.
- [Azure Well-Architected service guides](https://learn.microsoft.com/azure/well-architected/service-guides/) — service guide catalog.
