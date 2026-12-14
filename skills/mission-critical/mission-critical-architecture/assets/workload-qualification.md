# Workload qualification worksheet

Fill this in with the business owner before designing anything. The outcome may be "this workload
does not need a mission-critical design", which saves money and complexity.

## 1. Workload

| Field | Answer |
|-------|--------|
| Workload name | |
| Business owner | |
| Technical owner | |
| What it does (one sentence) | |
| Users (internal, consumers, partners, devices) and where they are | |
| Regulatory or data residency constraints | |

## 2. Cost of downtime

| Outage length | Financial impact | Safety impact | Regulatory / contractual impact | Reputational impact |
|---------------|------------------|---------------|----------------------------------|---------------------|
| 1 minute | | | | |
| 15 minutes | | | | |
| 1 hour | | | | |
| 1 day | | | | |

Is any impact on human health or safety? If yes, the workload is safety-critical; note who must
approve the design.

## 3. Flows

List user and system flows. Rate each High / Medium / Low:

- **High**: integral to core business functions (customer experience, financial transactions,
  security, health and safety); failure has significant immediate or long-term effect.
- **Medium**: needed for full functionality but not customer-facing; can be retried without
  immediate external effect.
- **Low**: no direct effect on core functions (nightly log transfer, optional survey).

| Flow | Type (user/system) | Criticality | Owner | Target availability | RTO | RPO | Peak load | Escalation path |
|------|--------------------|-------------|-------|---------------------|-----|-----|-----------|-----------------|
| | | | | | | | | |

## 4. Tier decision

| Tier | Typical SLO | RTO / RPO | Strategy | Matches? |
|------|-------------|-----------|----------|----------|
| 0 Mission critical | above 99.99% | seconds / near zero | Active-active, multi-region | |
| 1 Business critical | about 99.95% | minutes | Active-active or warm standby | |
| 2 Business operational | about 99.9% | hours | Active-passive warm or cold | |
| 3 Administrative | below 99.9% | hours to days | Backup and restore | |

Decision: Tier ___ for flows ___. Other flows: Tier ___.

## 5. Readiness to operate it

Answer yes/no. Two or more "no" answers mean: invest here before going multi-region.

- [ ] All infrastructure is deployed from code today.
- [ ] Releases are automated end to end with no manual steps.
- [ ] Telemetry from every component reaches one place, with correlation IDs.
- [ ] The team can run load tests and fault injection in a production-like environment.
- [ ] On-call exists with runbooks, and the team has rehearsed a recovery.
- [ ] The budget covers duplicate stamps during releases, multi-region data and 20–40% of each
      sprint on reliability work (the share Microsoft's operational guidance suggests).

## 6. Sign-off

| Role | Name | Date | Agreed tier and targets |
|------|------|------|-------------------------|
| Business owner | | | |
| Technical owner | | | |
