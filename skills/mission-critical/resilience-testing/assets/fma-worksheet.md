# Failure mode analysis: <workload>

| Field | Value |
|-------|-------|
| Version / date | |
| Reviewed by | |
| Architecture version (ADR / diagram link) | |
| Next review | after next architecture change or incident, at latest <date> |

## 1. Critical flows

| Flow | Type (user/system) | Criticality | Availability target | Owner |
|------|--------------------|-------------|---------------------|-------|
| | | | | |

## 2. Components and dependencies per flow

| Flow | Component | Layer (global/regional/stamp) | Internal / external | Strong / weak | Dependency's own target or limits |
|------|-----------|-------------------------------|---------------------|---------------|-----------------------------------|
| | | | | | |

## 3. Failure modes

Likelihood: Very low / Low / Medium / High. Outage: None / External only / Potential partial / Potential full / Full.
Consider read and write failures separately.

| ID | Flow | Component | Failure mode | Likelihood | Effect on flow and users | Mitigation (existing / planned) | Outage | Detection (signal, alert) | Tested by | Status |
|----|------|-----------|--------------|------------|--------------------------|----------------------------------|--------|---------------------------|-----------|--------|
| FM-01 | | | Region outage | | | | | | | |
| FM-02 | | | Zone outage | | | | | | | |
| FM-03 | | | Service outage | | | | | | | |
| FM-04 | | | DDoS / attack | | | | | | | |
| FM-05 | | | Misconfiguration | | | | | | | |
| FM-06 | | | Operator error | | | | | | | |
| FM-07 | | | Planned maintenance | | | | | | | |
| FM-08 | | | Overload | | | | | | | |
| FM-09 | | | Bad deployment | | | | | | | |
| FM-10 | | | Expired certificate / secret | | | | | | | |
| FM-11 | | | Quota or capacity exhausted | | | | | | | |
| FM-12 | | | Dependency slow (not down) | | | | | | | |

## 4. Accepted risks

| ID | Why accepted | Accepted by | Revisit on |
|----|-------------|-------------|------------|
| | | | |

## 5. Actions

| ID | Action | Owner | Due | Linked FM |
|----|--------|-------|-----|-----------|
| | | | | |
