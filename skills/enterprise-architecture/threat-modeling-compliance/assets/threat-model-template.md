# Threat model: <system name>

Keep this file in the system's repository (for example `docs/security/threat-model.md`)
and update it in the same pull request as any change to components, data flows or trust
boundaries.

| Field | Value |
|-------|-------|
| System | |
| Version / commit | |
| Owner (accountable) | |
| Participants | (dev, security, ops, product) |
| Date of last review | |
| Next review due | |
| Related decision records | |
| Applicable frameworks (as stated by compliance) | |

## 1. What are we working on?

### Purpose and scope

- What the system does:
- In scope:
- Out of scope (and why):

### Assets

| Asset | Classification | Why it matters (impact if compromised) |
|-------|----------------|----------------------------------------|
| Customer personal data | Confidential | |
| Payment tokens | Highly Confidential | |
| Admin credentials / deployment identities | Highly Confidential | |
| Service availability | n/a | |

### Assumptions and dependencies

- A1: (for example "The identity provider enforces MFA for all administrators")
- External dependencies and what we rely on them for:

### Data-flow diagram

Diagram as code keeps it reviewable. Replace with your system.

```mermaid
flowchart LR
  subgraph Internet["Trust boundary: Internet"]
    U[User browser]
    P[Payment provider]
  end
  subgraph Edge["Trust boundary: Edge"]
    G((API gateway / WAF))
  end
  subgraph App["Trust boundary: Application network"]
    API((Orders API))
    W((Worker))
    Q[(Queue)]
    DB[(Orders database)]
  end
  subgraph Ops["Trust boundary: Management plane"]
    CI((CI/CD pipeline))
  end
  U -- "F1 HTTPS, OIDC token, Confidential" --> G
  G -- "F2 HTTPS, mTLS or private link" --> API
  API -- "F3 TLS, managed identity" --> DB
  API -- "F4 AMQP, managed identity" --> Q
  Q -- "F5" --> W
  P -- "F6 HTTPS webhook, signed" --> G
  CI -- "F7 deploy, workload identity" --> API
```

### Flows

| Id | From → To | Protocol | AuthN / AuthZ | Data classification | Crosses boundary? |
|----|-----------|----------|---------------|---------------------|-------------------|
| F1 | User → Gateway | HTTPS | OIDC token | Confidential | Yes (Internet → Edge) |
| F2 | | | | | |

## 2. What can go wrong?

STRIDE: S spoofing, T tampering, R repudiation, I information disclosure, D denial of
service, E elevation of privilege. Add privacy threats (P) for personal data flows.

| Id | Element / flow | STRIDE | Threat description (attacker, action, result) | Likelihood (L/M/H) | Impact (L/M/H) | Priority |
|----|----------------|--------|-----------------------------------------------|--------------------|----------------|----------|
| T1 | F6 webhook | S, T | Attacker forges or replays a payment webhook to mark an order paid | M | H | High |
| T2 | F7 pipeline | E | Compromised pipeline identity deploys code with access to production data | L | H | High |
| T3 | DB | I | Over-broad read access exposes customer data | M | H | High |
| T4 | Orders API | R | Support user changes an order without an audit record | M | M | Medium |
| T5 | Gateway | D | Unthrottled requests exhaust the API | M | M | Medium |

## 3. What are we going to do about it?

Response: Mitigate / Eliminate / Transfer / Accept.

| Threat | Response | Mitigation as a testable requirement | Reference (ASVS / internal standard) | Test or verification | Owner | Work item | Status |
|--------|----------|--------------------------------------|---------------------------------------|----------------------|-------|-----------|--------|
| T1 | Mitigate | Verify webhook signature and timestamp; reject if older than 5 minutes or replayed nonce | | Integration test with forged and replayed payloads | | | Not started |
| T2 | Mitigate | Separate deployment identity per environment; no data-plane rights; protected branches and required review | | Policy check, identity role export | | | |
| T3 | Mitigate | Identity-based access only; least-privilege roles; private endpoint | | Access review, policy compliance | | | |
| T4 | Mitigate | Audit log of all support actions with user and time to a store support cannot modify | | Log query test | | | |
| T5 | Mitigate | Rate limit per client at the gateway | | Load test | | | |

Status values: Not started, Needs investigation, Not applicable (with justification),
Mitigated (with evidence link).

### Accepted and transferred risks

| Threat | Decision | Rationale | Residual risk | Approved by (role, name) | Date | Review by |
|--------|----------|-----------|---------------|--------------------------|------|-----------|
| | | | | | | |

## 4. Did we do a good enough job?

- [ ] DFD validated against deployment manifests and network configuration on ______
- [ ] Every boundary-crossing flow has been analysed
- [ ] Personal data flows have had a privacy pass
- [ ] Responses agreed by the accountable owner
- [ ] Each mitigation has a test or verification method
- [ ] High-priority mitigations scheduled before release
- [ ] Control register updated for new or changed controls

## Change log

| Date | Change | By |
|------|--------|----|
| | Initial model | |
