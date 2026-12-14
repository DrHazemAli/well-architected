# Secure development lifecycle and verification

Deep reference for the `threat-modeling-compliance` skill. Based on Microsoft's SDL
practices page, the Azure Well-Architected Framework's secure development lifecycle
guidance and the OWASP Developer Guide's ASVS page.

## Microsoft SDL practices

Microsoft lists ten practices. Use them as the skeleton of a lifecycle policy and map
each to concrete activities and evidence.

| # | Practice | Concrete activity | Evidence |
|---|----------|-------------------|----------|
| 1 | Establish security standards, metrics and governance | Written secure engineering standard; security metrics reviewed by leadership | Standard document, metric dashboard, review minutes |
| 2 | Require use of proven security features, languages and frameworks | Approved frameworks and libraries list; banned functions | Approved list, linter or build rules |
| 3 | Perform security design review and threat modeling | Threat model per system and per significant change | Versioned threat models, mitigation work items |
| 4 | Define and use cryptography standards | Approved algorithms, key lengths, key management via a vault | Crypto standard, code scanning rules, key vault configuration |
| 5 | Secure the software supply chain | Trusted sources, dependency scanning, approved and disallowed components, pipeline guardrails | Scan results, SBOMs, allow/deny lists |
| 6 | Secure the engineering environment | Hardened build agents, protected branches, least-privilege access to repos and pipelines | Repository and pipeline settings exports |
| 7 | Perform security testing | SAST in pull requests, DAST against running apps, penetration tests for critical systems | Scan reports as quality gates, pen test reports |
| 8 | Ensure operational platform security | Hardened runtime baselines, patching, network controls | Policy compliance, patch reports |
| 9 | Implement security monitoring and response | Security logging, alerting, incident response runbooks | Alert rules, incident records |
| 10 | Provide security training | Role-based training for engineers | Training completion records |

## Pipeline gates (WAF guidance)

- SAST as developers write code; DAST against the running application; both as quality gates.
- Treat vulnerable dependencies as supply-chain risks; source frameworks and libraries
  from verified providers; block unapproved components in the pipeline.
- Never store credentials or secrets in source control; use a vault, and prefer managed
  identities so there is no secret at all.
- Treat pipelines as high-value targets: clean build agents (Microsoft-hosted agents
  provide a clean environment per run), trusted tasks and extensions only, separate
  production from non-production stages.
- Release progressively (feature flags, staged rollouts).

## Turning threats into requirements with ASVS

The OWASP Application Security Verification Standard defines security requirements for
verifying web applications, organized in chapters from architecture and threat modeling
through configuration.

| Level | Intended for |
|-------|--------------|
| Level 1 | Low assurance; first steps; a portfolio-wide baseline; largely testable from outside |
| Level 2 | Applications handling sensitive data; recommended for most applications |
| Level 3 | The most critical applications needing the highest trust (high-value transactions, sensitive medical data, high-safety contexts) |

How to use it:

1. Choose the level per application from its risk and data classification.
2. Filter requirements to those that apply to the application's features.
3. Link each threat mitigation to the ASVS requirement it satisfies, so verification
   (test, review or scan) is defined.
4. Use the OWASP Cheat Sheets indexed by ASVS section as implementation guidance.

ASVS has had several releases with different numbering. Record the version you use in
every requirement reference, and read the current text from the official OWASP sources.

## Definition of done additions

For a change that alters architecture or trust boundaries:

- [ ] Threat model updated in the same pull request or linked change.
- [ ] New mitigations filed and linked; high-severity ones done before release.
- [ ] Security tests added for new mitigations.
- [ ] Pipeline security gates passed (SAST, dependency, secret, IaC/policy scan).
- [ ] Any accepted risk recorded with approver and review date.
