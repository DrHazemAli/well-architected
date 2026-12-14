---
name: threat-modeling-compliance
description: >-
  Runs threat modeling and turns its results into a secure development lifecycle and
  audit-ready controls: data-flow diagrams with trust boundaries, STRIDE analysis, the
  Microsoft Threat Modeling Tool and OWASP guidance, mitigations and risk acceptance,
  then mapping controls to ISO/IEC 27001, SOC 2, NIST CSF 2.0 and GDPR principles with
  evidence and policy as code. Use when the user asks for a threat model, STRIDE, a
  security design review, SDL, ASVS, compliance mapping, audit readiness, control
  evidence, or Azure Policy and Defender for Cloud regulatory compliance.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, threat-modeling, stride, sdl, owasp, asvs, compliance, iso-27001, soc-2, nist-csf, gdpr, policy-as-code, audit"
---

# Threat Modeling and Compliance

Threat modeling finds design flaws while they are cheap to fix; compliance proves to
others that the right controls exist and work. Both fail the same way: a document
written once for a gate and never updated. Good looks like this: every significant
system has a living threat model built from a data-flow diagram; each threat has an
owner and a decision (mitigate, eliminate, transfer, accept) that is tracked to closure;
mitigations become testable requirements and automated checks; and one internal control
set is mapped to the frameworks the organization must meet, with evidence produced by
the pipeline rather than collected in a panic before the audit.

This skill describes controls and engineering practice. It is not legal advice. Which
laws and frameworks apply, and whether an organization complies, are decisions for its
legal, compliance and audit professionals. Point users to the official texts.

## When to use

- Threat modeling a new system, feature or architecture change; reviewing an existing model.
- Embedding security into the development lifecycle (SDL, DevSecOps gates).
- Turning security requirements into verifiable ones (OWASP ASVS).
- Mapping technical controls to ISO/IEC 27001, SOC 2, NIST CSF 2.0 or GDPR obligations.
- Preparing evidence for an audit; implementing policy as code; using Azure Policy or
  Defender for Cloud regulatory compliance.

## When not to use

- Secure coding details (input validation, injection, secrets in code): use `security-practices`.
- Identity architecture across the enterprise: use `enterprise-identity-access`.
- Azure security services configuration in depth: use `azure-identity-security`.
- Architecture review boards and decision records in general: use `architecture-governance`.
- Interpreting what a regulation legally requires: refer the user to counsel and the official text.

## Core principles

1. **Model the system you actually run.** A data-flow diagram with trust boundaries is
   the backbone; if it does not match reality, the threats will not either.
2. **Ask the four questions** (Threat Modeling Manifesto, OWASP): What are we working
   on? What can go wrong? What are we going to do about it? Did we do a good enough job?
3. **Early and continuous.** Threat model at design time and update it when the
   architecture changes. It is a design discipline, not a late audit.
4. **Every threat gets a decision and an owner.** Mitigate, eliminate, transfer or
   accept. Acceptance is explicit, recorded and signed by someone with authority.
5. **Assume breach.** Plan what happens when a control fails, and layer defences.
6. **Controls once, map many.** Maintain one internal control set; map each control to
   the framework requirements it supports. Do not build a programme per framework.
7. **Evidence by default.** Controls that run in pipelines and policy engines produce
   their own audit trail. Manual evidence is the exception.
8. **A dashboard score is not compliance.** Automated assessments cover only what can
   be checked automatically; certification and attestation are done by auditors.

## Workflow

1. **Scope** (What are we working on?). Ask for: purpose, users, data handled and its
   classification, deployment environment, external dependencies, existing security
   requirements, applicable frameworks (as stated by the user's compliance team), and
   what changed since the last model.
2. **Draw the DFD.** External entities, processes, data stores, data flows and trust
   boundaries. Label each flow with protocol, authentication and data classification.
   Keep it at a level where one diagram fits a screen; add detail diagrams for risky areas.
3. **Identify threats** (What can go wrong?). Walk each element and each flow that
   crosses a trust boundary with STRIDE. Add privacy threats (LINDDUN is one method)
   when personal data is involved. See [references/stride-and-dfd.md](references/stride-and-dfd.md).
4. **Rate and decide** (What are we going to do?). Rank by likelihood and impact, note
   fix effort, and choose a response per threat. Write mitigations as testable
   requirements; reference ASVS requirements where they fit.
5. **Track.** File each mitigation as a work item with an owner and due date. Record
   accepted risks with the approver and a review date.
6. **Validate** (Did we do a good enough job?). Review with developers, security and an
   operations owner: does the DFD match the system, are all boundary crossings covered,
   are mitigations testable and tested?
7. **Embed in the lifecycle.** Add the threat model review to the definition of done for
   architecture changes; add automated checks (SAST, dependency and secret scanning,
   IaC and policy checks) to pipelines. See the SDL practices in
   [references/sdl-and-verification.md](references/sdl-and-verification.md).
8. **Map controls to frameworks.** For each control: objective, owner, how it operates,
   frequency, evidence, and mapped requirements (ISO/IEC 27001 Annex A, SOC 2 criteria,
   NIST CSF function and category, GDPR principle). Use
   [assets/control-register.csv](assets/control-register.csv) and
   [references/control-mapping.md](references/control-mapping.md).
9. **Automate evidence and guardrails** with policy as code and pipeline logs; see
   [references/evidence-and-policy-as-code.md](references/evidence-and-policy-as-code.md).
10. **Produce:** the threat model document (start from
    [assets/threat-model-template.md](assets/threat-model-template.md)), the mitigation
    backlog, the risk acceptance log, the control register and the evidence plan.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| New system or major change | Full DFD plus STRIDE session with dev, security and ops | Design-time fixes are cheapest |
| Small change inside an existing model | Update the affected part of the DFD and threats in the pull request | Keeps the model alive without a meeting |
| Team new to threat modeling | Microsoft Threat Modeling Tool with the Azure or SDL template, or a whiteboard DFD plus STRIDE | Generated threats prompt discussion; the tool tracks status |
| Model must live with the code | Text-based model (Markdown template, diagrams as code) in the repository | Reviewed and versioned with the change |
| Personal data processing | Add a privacy threat pass (for example LINDDUN) and minimisation review | STRIDE alone under-covers privacy harms |
| Need verifiable app security requirements | OWASP ASVS at Level 2 for most applications; Level 3 for the most critical | ASVS describes Level 2 as recommended for most apps |
| Several frameworks apply | One control register mapped to each framework | Avoids duplicated controls and evidence |
| Controls can be checked by machine | Policy as code in audit mode, then enforce, environment by environment | Continuous evidence, fewer surprises |
| Control is a cloud provider's responsibility | Use the provider's audit reports and note your complementary responsibilities | Shared responsibility; do not re-test what the provider attests |
| Risk owner declines to fund a mitigation | Formal risk acceptance with approver and review date | WAF: stakeholders who decline a control must acknowledge the risk |

## Patterns and anti-patterns

```text
✅ Threat: "Attacker replays a captured webhook to the Orders API" (Spoofing/Tampering,
   flow F4 crossing the internet boundary). Response: mitigate. Requirement: verify
   HMAC signature and timestamp, reject after 5 minutes. Test: integration test with a
   replayed payload. Owner: Orders team. Status: Mitigated in v2.3.
❌ Threat: "Hackers could attack the API." Response: "Use security best practices."
```

```text
✅ Control C-12 "Production changes are peer reviewed and deployed by pipeline".
   Evidence: branch protection settings export, pull request records, pipeline logs.
   Maps to: ISO/IEC 27001 change management, SOC 2 change management criteria,
   NIST CSF Protect.
❌ A separate spreadsheet of screenshots for each framework, assembled the week before
   each audit.
```

```text
✅ "Defender for Cloud shows 92% on the ISO/IEC 27001 standard; greyed-out controls
   are verified manually and listed in the register."
❌ "We passed the dashboard, so we are ISO 27001 compliant."
```

## Azure mapping

| Need | Microsoft option | Notes |
|------|------------------|-------|
| Drawing DFDs and generating STRIDE threats | Microsoft Threat Modeling Tool (Azure Threat Model Template, SDL TM Knowledge Base) | Threat states: Not Started, Needs Investigation, Not Applicable, Mitigated |
| Secure lifecycle practices | Microsoft SDL practices; WAF secure development lifecycle guidance | Ten SDL practices, from standards and governance to training |
| Guardrails as code | Azure Policy definitions, initiatives, assignments and exemptions in Git | Test with enforcement disabled, then enable |
| Framework mapping | Azure Policy regulatory compliance initiatives; Defender for Cloud regulatory compliance dashboard | Default standard is the Microsoft cloud security benchmark; add ISO/IEC 27001:2022, SOC 2, NIST CSF v2.0 and others |
| Provider's own attestations | Service Trust Portal (ISO certificates, SOC reports, bridge letters) | Read the user entity responsibilities section of SOC reports |
| Secrets | Azure Key Vault and managed identities | Never store secrets in source control |

## Checklist

- [ ] The DFD shows external entities, processes, stores, flows and trust boundaries, and matches the deployed system.
- [ ] Every flow that crosses a trust boundary was analysed with STRIDE.
- [ ] Personal data flows were analysed for privacy threats.
- [ ] Each threat has a response, an owner and a status; mitigations are testable requirements.
- [ ] Accepted risks name the approver, rationale and review date.
- [ ] The threat model is versioned and updated with architecture changes.
- [ ] Pipelines run SAST, dependency scanning, secret scanning and IaC/policy checks as gates.
- [ ] Application requirements reference an ASVS level chosen for the system's risk.
- [ ] Each internal control has an owner, frequency, evidence source and framework mappings.
- [ ] Controls that are the cloud provider's responsibility are backed by current provider reports.
- [ ] Policy as code runs in audit mode before enforcement; exemptions are in Git with expiry.
- [ ] Evidence is stored in a system of record with retention that covers the audit period.
- [ ] Nobody describes a dashboard score as certification or legal compliance.

## Sharp edges

- **Shelfware threat model.** Symptom: model dated two releases ago. Cause: done once
  for a gate. Fix: keep it in the repository, update it in the pull request that changes
  the architecture, and review it when trust boundaries change.
- **Diagram fiction.** Symptom: the DFD omits the admin portal, the batch export or the
  third-party analytics script. Fix: validate the DFD against deployment manifests,
  network rules and traffic, not memory.
- **Unowned "accept".** Symptom: risks accepted by the engineer who found them. Fix:
  acceptance only by an accountable risk owner, recorded with a review date.
- **Transfer is not mitigation.** Moving a risk to a vendor or insurer does not reduce
  likelihood or impact; document the residual risk (OWASP).
- **Compliance by screenshot.** Symptom: weeks of evidence gathering before each audit.
  Fix: controls embedded in pipelines and policy, evidence stored automatically, signed
  where gathered outside the system of record (Fowler).
- **Score equals compliance.** Defender for Cloud cannot assess controls it cannot check
  automatically (shown greyed out), and Azure Policy gives only a partial view of
  compliance; you still engage an assessor for your own controls (Azure ISO/IEC 27001
  page). Azure Policy's regulatory compliance feature is marked preview.
- **Framework versions drift.** ISO/IEC 27001:2022, NIST CSF 2.0 (February 2024) and
  ASVS releases change control numbering. Record the exact version in each mapping.
- **Legal conclusions.** Do not tell a user they are "GDPR compliant" or that a law does
  not apply. Describe controls and evidence; refer applicability to counsel.

## Related skills

- `security-practices` — secure coding and application-level controls.
- `enterprise-identity-access` — identity, privileged access and access reviews.
- `azure-identity-security` — Azure security services that implement mitigations.
- `architecture-governance` — where threat model reviews sit in design governance.
- `data-platform-architecture` — classification, retention and privacy in data platforms.
- `platform-engineering` — putting guardrails into golden paths.
- `devops-cicd` — pipeline gates that produce evidence.
- `software-lifecycle` — security evidence at each lifecycle gate.

## Reference files

| File | Read it when |
|------|--------------|
| [references/stride-and-dfd.md](references/stride-and-dfd.md) | Drawing the DFD, running STRIDE, rating threats, using the Microsoft tool |
| [references/sdl-and-verification.md](references/sdl-and-verification.md) | Embedding security in the lifecycle, choosing ASVS levels, pipeline gates |
| [references/control-mapping.md](references/control-mapping.md) | Building a control register mapped to ISO/IEC 27001, SOC 2, NIST CSF 2.0 and GDPR |
| [references/evidence-and-policy-as-code.md](references/evidence-and-policy-as-code.md) | Automating evidence, Azure Policy as code, Defender for Cloud regulatory compliance |
| [assets/threat-model-template.md](assets/threat-model-template.md) | Writing a threat model document |
| [assets/control-register.csv](assets/control-register.csv) | Starting a control register |
| [assets/policy-require-classification-tag.json](assets/policy-require-classification-tag.json) | Starting an Azure Policy as code repository |

## Sources

- [Threat Modeling Cheat Sheet — OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html) — four questions, DFDs, STRIDE, responses, review.
- [Threats — Microsoft Threat Modeling Tool](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-threats) — STRIDE definitions.
- [Getting started — Microsoft Threat Modeling Tool](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-getting-started) — templates, DFD elements, threat states, reports.
- [Microsoft Security Development Lifecycle practices](https://www.microsoft.com/en-us/securityengineering/sdl/practices) — the ten SDL practices.
- [Architecture strategies for securing a development lifecycle — Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/security/secure-development-lifecycle) — threat modeling as design discipline, supply chain, secrets, pipelines, risk acceptance.
- [ASVS — OWASP Developer Guide](https://devguide.owasp.org/en/03-requirements/05-asvs/) — verification levels and use as requirements.
- [NIST releases version 2.0 of the Cybersecurity Framework — NIST](https://www.nist.gov/news-events/news/2024/02/nist-releases-version-20-landmark-cybersecurity-framework) — six functions including Govern, resources.
- [ISO/IEC 27001 — Azure compliance offering](https://learn.microsoft.com/en-us/azure/compliance/offerings/offering-iso-27001) — ISMS, 2022 version, shared responsibility, Service Trust Portal.
- [SOC 2 Type 2 — Azure compliance offering](https://learn.microsoft.com/en-us/azure/compliance/offerings/offering-soc-2) — Trust Services Criteria categories, Type 2, user entity responsibilities.
- [Principles of personal data processing under the GDPR — European Commission](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/principles-gdpr_en) — seven principles.
- [Regulatory compliance in Defender for Cloud — Microsoft Learn](https://learn.microsoft.com/en-us/azure/defender-for-cloud/concept-regulatory-compliance-standards) — standards, automated assessment limits, reports.
- [Regulatory Compliance in Azure Policy initiative definitions — Microsoft Learn](https://learn.microsoft.com/en-us/azure/governance/policy/concepts/regulatory-compliance) — control groups, Customer/Microsoft/Shared responsibility.
- [Design Azure Policy as Code workflows — Microsoft Learn](https://learn.microsoft.com/en-us/azure/governance/policy/concepts/policy-as-code) — file layout, test, remediate, enforce.
- [Compliance in a DevOps Culture — Carl Nygard, martinfowler.com](https://martinfowler.com/articles/devops-compliance.html) — pipeline controls, evidence, policy as code, audit trails.
