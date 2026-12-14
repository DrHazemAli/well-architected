# Well-Architected Review: <workload name>

| Field | Value |
|-------|-------|
| Review date | YYYY-MM-DD |
| Milestone name | <workload>-<YYYY-MM>-<design|baseline|follow-up> |
| Reviewers | <names and roles> |
| Workload owner | <name> |
| Scope | <subscriptions / resource groups / components in scope> |
| Out of scope | <for example: landing zone platform, shared networking> |
| Assessment used | Core Well-Architected Review / Advisor assessment / design review only |
| Previous review | <date and milestone, or "first review"> |

## 1. Workload summary

- **Purpose:** <one paragraph>
- **Users and scale:** <user base, peak load>
- **Regions and zones:** <regions, zone configuration>
- **Architecture diagram:** <link>
- **IaC repository:** <link>

## 2. Critical flows and targets

| Flow | Criticality | Availability target (SLO) | RTO | RPO | Latency target | Current measurement |
|------|-------------|---------------------------|-----|-----|----------------|---------------------|
| <for example: checkout> | High | <agreed value> | <value> | <value> | <p95 value> | <value or "not measured"> |

If a target has not been agreed with the business, write "not defined" and raise it as a finding.

## 3. Pillar scorecard

| Pillar | Met | Partial | Not met | Unknown | N/A | Headline |
|--------|-----|---------|---------|---------|-----|----------|
| Reliability (RE:01–RE:10) | | | | | | |
| Security (SE:01–SE:12) | | | | | | |
| Cost Optimization (CO:01–CO:14) | | | | | | |
| Operational Excellence (OE:01–OE:11) | | | | | | |
| Performance Efficiency (PE:01–PE:12) | | | | | | |

## 4. Findings

Use one row per finding. Keep the finding factual and the evidence specific.

| ID | Code | Finding | Evidence | Risk to the business | Recommendation | Trade-off accepted or rejected | Priority | Effort | Owner | Due |
|----|------|---------|----------|----------------------|----------------|-------------------------------|----------|--------|-------|-----|
| F-01 | RE:04 | <what is wrong> | <file:line, setting, document> | <impact> | <concrete change> | <pillar impact and decision> | P1 | S/M/L | <name> | <date> |

Priority scale:
- **P1:** security exposure, single point of failure on a critical flow, no recovery capability, or no ability to detect failure. Fix before go-live or within the current sprint.
- **P2:** material risk or waste with a workaround. Plan within the quarter.
- **P3:** optimization. Add to the backlog and revisit at the next review.

## 5. Trade-off decisions

| Decision | Pillar favored | Pillar(s) affected | Rationale | Decided by | Date |
|----------|----------------|--------------------|-----------|------------|------|
| <for example: single region with zone redundancy, no secondary region> | Cost Optimization | Reliability | RTO target allows restore from geo-redundant backup | <name> | <date> |

## 6. Tool output reconciled

| Source | Items reviewed | Accepted into backlog | Dismissed (reason) |
|--------|----------------|-----------------------|--------------------|
| Azure Advisor | | | |
| Defender for Cloud recommendations | | | |
| Well-Architected Review CSV export | | | |

## 7. Backlog import

- Backlog system: <Azure Boards / GitHub Issues / other>
- Link to imported items or query: <link>
- Tag used: `waf-<workload>-<milestone>`

## 8. Next steps

- Next review date / milestone: <date>
- Hand-offs: <skill or team, for example landing zone team for network findings>
