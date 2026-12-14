# Workload assessment and decision record

One per workload. Keep in the programme repository; update when assumptions change.

## Identity

| Field | Value |
|-------|-------|
| Workload | |
| Business owner | |
| Technical owner | |
| Business capability served | |
| Criticality (low / medium / high / mission-critical) | |
| Assessment depth (light / standard / deep) | |

## Current state

- Technology stack and versions:
- Support status and end-of-support dates:
- Users and peak usage (measured):
- Data stores, size, change rate:
- Availability and recovery objectives:
- Known problems (performance, reliability, debt, security):
- Planned changes in the next 1–2 years:

## Dependencies

| Depends on / depended on by | Type (API, DB, file, queue) | Must move together? | Notes |
|-----------------------------|-----------------------------|---------------------|-------|
| | | | |

Dependency group id:

## Constraints

- Regulatory, residency, contractual:
- Acceptable downtime:
- Execution restrictions (change freezes, business calendar):
- Skills available:

## Rationalization

Decision: Retire / Retain / Replace / Migrate

Rationale:

If Retain: review date ______. If Replace: candidate SaaS ______ and customization needed ______.

## Migration strategy (if Migrate)

Decision: Rehost / Replatform / Refactor / Rearchitect / Rebuild

| Question | Answer |
|----------|--------|
| Programme default strategy | |
| Is this an exception? Why? | |
| Changes required to migrate | |
| Optional modernization (separate) | |
| Blockers and remediation | |
| Proposed target (services, major dependencies) | |

## Delivery approach

- Displacement patterns (strangler facade, ACL, event interception, branch by abstraction, parallel run):
- Transitional components with removal dates:
- Data approach (system of record per phase, sync, reconciliation):
- Downtime approach (with downtime / near-zero):
- Wave or phase:

## Business case summary

| Item | Value |
|------|-------|
| Current annual cost | |
| Target annual cost | |
| Migration investment | |
| Transition (dual running) cost | |
| Benefits | |

## Approval

| Decision | Approve / Revise / Do not proceed |
|----------|-----------------------------------|
| Approved by | |
| Date | |
| Re-review trigger | |
