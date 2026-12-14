# Operational Excellence pillar: checklist and trade-offs

Goal: responsible development and operations. Design principles: **Embrace DevOps culture**,
**Establish development standards**, **Evolve operations with observability**, **Automate for
efficiency**, **Adopt safe deployment practices**.

Paraphrased from the
[Operational Excellence design review checklist](https://learn.microsoft.com/azure/well-architected/operational-excellence/checklist).
At the time of writing the checklist has eleven items (OE:01–OE:11).

## Checklist (OE:01–OE:11)

| Code | Recommendation (paraphrased) | What to look for | Guide |
|------|------------------------------|------------------|-------|
| OE:01 | Define standard practices for developing and operating the workload; clear accountability; blameless, learning culture. | Ownership map, on-call, blameless post-incident reviews. | [DevOps culture](https://learn.microsoft.com/azure/well-architected/operational-excellence/devops-culture) |
| OE:02 | Standardize routine, ad hoc and emergency operations so they are consistent and predictable. | Runbooks for common and emergency tasks. | [Operations tasks](https://learn.microsoft.com/azure/well-architected/operational-excellence/formalize-operations-tasks) |
| OE:03 | Formalize processes across the full SDLC and make them visible to the team and stakeholders. | Documented workflow from idea to release, visible backlog. | [Development practices](https://learn.microsoft.com/azure/well-architected/operational-excellence/formalize-development-practices) |
| OE:04 | Use industry-standard development and QA practices; standardize tools, source control, patterns, docs and style. | Branch policies, code review, linters, shared templates. | [Tools and processes](https://learn.microsoft.com/azure/well-architected/operational-excellence/tools-processes) |
| OE:05 | Use a standardized IaC approach; consistent style, modules and QA; prefer declarative. | Bicep or Terraform in source control; no portal-only resources. | [IaC](https://learn.microsoft.com/azure/well-architected/operational-excellence/infrastructure-as-code-design) |
| OE:06 | Build a workload supply chain: automated pipelines that test and promote changes through all environments and gates. | CI/CD with environment promotion and quality gates. | [Supply chain](https://learn.microsoft.com/azure/well-architected/operational-excellence/workload-supply-chain) |
| OE:07 | Design a monitoring stack that captures telemetry, metrics and logs from infrastructure and code. | Application Insights or OpenTelemetry, Log Analytics, dashboards. | [Observability](https://learn.microsoft.com/azure/well-architected/operational-excellence/observability), [Instrumentation](https://learn.microsoft.com/azure/well-architected/operational-excellence/instrument-application) |
| OE:08 | Run a structured incident management process with roles, documented procedures and architecture that supports fast detection, diagnosis and recovery. | Severity definitions, incident commander role, communication plan. | [Incident response](https://learn.microsoft.com/azure/well-architected/operational-excellence/incident-response) |
| OE:09 | Adopt testing practices aligned with business objectives and quality standards. | Unit, integration, load and resilience tests in pipelines. | [Testing](https://learn.microsoft.com/azure/well-architected/operational-excellence/testing) |
| OE:10 | Make automation reliable, secure and maintainable; automate repetitive tasks with clear ROI. | Automation with managed identities, idempotent scripts, tested runbooks. | [Automation](https://learn.microsoft.com/azure/well-architected/operational-excellence/enable-automation) |
| OE:11 | Define safe deployment practices: small incremental releases, quality gates, progressive exposure, plans for routine and emergency deployments. | Deployment slots, revisions, rings or canaries; rollback procedure; hotfix path. | [Safe deployments](https://learn.microsoft.com/azure/well-architected/operational-excellence/safe-deployments) |

Related skills: `devops-cicd`, `azure-iac-bicep`, `azure-observability`, `zero-downtime-deployment`.

## Trade-offs (from Microsoft's operational excellence trade-offs page)

| Against | Trade-off |
|---------|-----------|
| Reliability | Safe deployment tooling and layered IaC add interaction points and misconfiguration risk; faster cadence and denser components can increase outage risk. |
| Security | Build agents, automation and control planes add surface area; detailed telemetry can leak sensitive data; shared identities and log sinks weaken segmentation. |
| Cost | Extra environments, side-by-side deployments and telemetry storage cost money; on-call and training take time from delivery; many tools add licensing cost. |
| Performance Efficiency | Instrumentation and side-by-side deployments consume capacity; gateways and brokers add latency. |

Source: [Operational Excellence trade-offs](https://learn.microsoft.com/azure/well-architected/operational-excellence/tradeoffs).

## Questions to ask the team

1. Can you rebuild production from source control alone?
2. How long does a change take from merge to production, and how do you roll it back?
3. Which alerts woke someone up last month, and were they actionable?
4. Which operational tasks are still manual?
