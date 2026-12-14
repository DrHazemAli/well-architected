# Design methodology, principles and design areas

Condensed from Microsoft's mission-critical guidance in the Azure Well-Architected Framework.
Use it to explain *why* a recommendation is made and to check a design for gaps.

## What "mission-critical" means

- **Workload**: a collection of application resources that support a common business goal or
  process (APIs, data stores, messaging, identity and so on, working together).
- **Mission-critical**: a criticality level where unavailability or underperformance has a
  significant financial cost (business-critical) or human cost (safety-critical).
- **Availability is more than uptime**: it means consistent service and performance relative to a
  known healthy state. A system that is "up" but too slow to complete checkout is unavailable for
  that flow.

Three recurring challenges: complexity at scale (deep platform knowledge needed), inevitable
failure (correlated and cascading failures, so reliability must be an application concern, not
only an infrastructure concern), and operational maturity (engineering rigor across the
lifecycle and the ability to learn from failure).

## The design methodology (five steps)

| Step | What it asks of you |
|------|---------------------|
| 1. Design for your reliability objectives | Define acceptable downtime (SLO), RTO and RPO first. Revisit them once cost and complexity are visible. A single-region, multi-zone setup may suffice; avoid defaulting to active-active multi-region without strong requirements. If you must recover in under a minute, backup-based or active-passive strategies are likely too slow. |
| 2. Strive for end-to-end automation | Automate deployment and ongoing management (patching, scaling, monitoring). Prefer declarative templates; use scripts only when templates are not viable. |
| 3. Design for zero-downtime deployments | Rigorous prerelease testing, highly available deployment tooling, the same artifacts and processes in every environment. End-to-end automation is mandatory. |
| 4. Design for fast failure detection and recovery | Start with a health model. Define healthy and unhealthy per component from real user flows and business thresholds; make dependencies explicit to limit blast radius. |
| 5. Evolve with Azure | Keep the design modular so new platform capabilities can be adopted; prefer managed services; review the design regularly against the platform roadmap. |

## Design principles by pillar

**Reliability**

- Active/active design across availability zones and regions where possible.
- Blast radius reduction and fault isolation: anticipate failures from individual components up
  to entire regions.
- Observe application health relative to a known healthy state.
- Drive automation in testing, deployment and management to remove human error.
- Design for self-healing: predefined remediation connected to known failure modes.
- Complexity avoidance in both the solution and operational processes.

**Performance efficiency**

- Design for scale-out with scale units.
- Automate scale operations and know how long they take, aligned with the health model.
- Continuous validation: automated tests in CI/CD, load tests against a baseline with
  synchronized chaos experiments; optionally a subset in production, for example against a new
  blue/green stamp before it receives traffic.
- Reduce overhead with managed compute and containers.
- Establish a performance baseline and find bottlenecks with detailed telemetry.
- Model capacity so you can plan scale levels for a given load profile.

**Operational excellence**

- Loosely coupled components for independent testing, deployment and updates.
- Fully automated build and release.
- Developer agility through short-lived environments tied to feature branches.
- Quantify operational health with full instrumentation and a health model.
- Rehearse recovery and practice failure (BC/DR drills, frequently).
- Continuous operational improvement driven by the health model.

**Security**

- Monitor the security of the whole solution and plan incident response (SIEM).
- Model and test against threats (penetration tests, static analysis, code scanning).
- Identify and protect endpoints (WAF, firewalls, DDoS protection).
- Protect against code-level vulnerabilities and patch dependencies.
- Automate and use least privilege across application and control plane.
- Classify and encrypt data; manage keys and certificates securely.

**Cost optimization** (no named principles; guidance)

- Reliability has obvious cost trade-offs; evaluate them against workload requirements.
- Duplicating and distributing resources across regions costs money; do not over-engineer or
  over-provision beyond business requirements.
- Engineering investment in IaC, deployment automation and test automation costs time that could
  have gone to features. Budget it explicitly.

## Design areas and where this repository covers them

| Microsoft design area | Covered by |
|-----------------------|-----------|
| Application design (scale units, loose coupling, resiliency patterns) | this skill, `architecture-patterns`, `design-patterns` |
| Application platform (regions, zones, containers, compute choice) | this skill, `azure-app-hosting` |
| Data platform | `multi-region-data`, `azure-data-services` |
| Networking and connectivity | `global-traffic-routing`, `azure-landing-zones` |
| Health modeling and observability | `health-modeling`, `azure-observability` |
| Deployment and testing | `zero-downtime-deployment`, `resilience-testing` |
| Security | `azure-identity-security`, `threat-modeling-compliance` |
| Operational procedures | `mission-critical-operations` |

Design areas are interconnected: a change in one affects others. Start with the area most
critical to the business, then review its trade-offs against the rest.

## Application design notes worth repeating

- **Scale units** compartmentalize the system and standardize adding and removing capacity. A
  scale unit can include code components, hosting platforms, deployment stamps and even
  subscriptions. Example from the guidance: an AKS cluster supports up to 5,000 nodes, so two
  scale units give 10,000.
- **Measure scale-out and scale-in durations** and track them as operational metrics.
- **Loose coupling**: align microservice boundaries with critical user flows; prefer asynchronous,
  event-driven communication; use the Outbox and Idempotent Consumer patterns so each message is
  processed correctly.
- **Application-level resilience**: retries with back-off, circuit breakers, graceful
  degradation (accept an order and process it when the downstream system recovers), correlation
  IDs on all calls returned to callers, structured logging to a unified sink.
- **Per-service health checks** report only the service's own ability to function, not decoupled
  dependencies, so you can tell which service failed.
- **SDK maturity matters**: missing retry policies, circuit breakers or connection modes in a
  language SDK means custom code to maintain.

## Self-assessment

Microsoft publishes a mission-critical Well-Architected review: a self-assessment based on the
design methodology that benchmarks a production workload's maturity and returns recommendations.
Run it after the design is drafted and compare its findings with your own.
