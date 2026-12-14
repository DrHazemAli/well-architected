# Mapping controls to frameworks

Deep reference for the `threat-modeling-compliance` skill. Practical guidance on keeping
one internal control set and mapping it to ISO/IEC 27001, SOC 2, NIST CSF 2.0 and GDPR
principles.

**Not legal advice.** Whether a framework or law applies, and whether controls satisfy
it, is decided by the organization's legal, compliance and audit professionals using
the official texts. This reference describes engineering controls and how to organize
evidence.

## The frameworks at a glance

| Framework | What it is | Outcome you get | Official source |
|-----------|------------|-----------------|-----------------|
| ISO/IEC 27001 | International standard specifying an information security management system (ISMS) that brings security under explicit management control; current version 2022. ISO/IEC 27002 gives implementation guidance but is not certifiable | Certification by an accredited certification body | ISO (iso.org) |
| SOC 2 | AICPA attestation on a service organization's controls against the Trust Services Criteria: security, availability, processing integrity, confidentiality, privacy | A CPA firm's report. Type 2 covers design and operating effectiveness over a period | AICPA (aicpa-cima.com) |
| NIST CSF 2.0 | Voluntary framework of cybersecurity outcomes, released February 2024, for organizations of any sector and size. Six functions: Govern, Identify, Protect, Detect, Respond, Recover | A current and target profile; no certification | NIST (nist.gov/cyberframework) |
| GDPR | EU regulation on processing personal data. Principles: lawfulness, fairness and transparency; purpose limitation; data minimisation; accuracy; storage limitation; integrity and confidentiality; accountability | Legal obligations; accountability requires demonstrating compliance | EUR-Lex, European Commission |

## One control, many mappings

Design a control register where each row is one internal control. Columns:

| Column | Content |
|--------|---------|
| Control id and name | `C-12 Peer-reviewed, pipeline-only production changes` |
| Objective | What risk it addresses (link to threats in threat models) |
| Owner | Accountable person or team |
| Type | Preventive, detective, corrective |
| Operation | Automated, manual, hybrid |
| Frequency | Continuous, per change, daily, quarterly |
| Scope | Systems or subscriptions it covers |
| Implementation | Tool or process (branch protection, Azure Policy assignment, access review) |
| Evidence | What proves it operated, and where it is stored |
| Responsibility | Customer, provider (cloud), shared |
| ISO/IEC 27001 | Annex A control reference from the version you are certified against |
| SOC 2 | Trust Services Criteria reference from your auditor's criteria set |
| NIST CSF 2.0 | Function and category |
| GDPR | Principle or article your counsel associates with it |
| Last tested, result | For internal audit |

A starter file is in `assets/control-register.csv`. Fill framework references from the
official texts you license or download; do not invent control numbers.

## Example mappings by engineering control (conceptual)

| Engineering control | ISO/IEC 27001 area | SOC 2 category | NIST CSF 2.0 function | GDPR principle |
|---------------------|--------------------|----------------|-----------------------|----------------|
| Threat modeling for significant changes | Secure development, risk assessment | Security | Identify, Protect | Integrity and confidentiality; accountability |
| Peer review and pipeline-only deploys | Change management | Security, processing integrity | Protect | Integrity and confidentiality |
| MFA and conditional access for admins | Access control, authentication | Security | Protect | Integrity and confidentiality |
| Quarterly access reviews | Access rights management | Security, confidentiality | Govern, Protect | Accountability |
| Encryption at rest and in transit | Cryptography | Confidentiality | Protect | Integrity and confidentiality |
| Centralized security logging and alerting | Logging and monitoring | Security | Detect | Integrity and confidentiality; accountability |
| Incident response runbooks and exercises | Incident management | Security, availability | Respond, Recover | Accountability |
| Backups with tested restore | Backup, continuity | Availability | Recover | Integrity and confidentiality |
| Data classification and retention rules | Information classification, records | Confidentiality, privacy | Identify, Protect | Purpose limitation; minimisation; storage limitation |
| Supplier security review | Supplier relationships | Security | Govern | Accountability |

Use the area names to find the exact requirement in the official text and record the
precise reference and version in the register.

## Shared responsibility with a cloud provider

- Azure Policy regulatory compliance initiatives classify controls as Customer,
  Microsoft or Shared responsibility. For Microsoft-responsible controls, Azure shows
  audit results based on third-party attestation.
- Microsoft's ISO/IEC 27001 certificate and SOC 2 Type 2 reports for in-scope services are
  available from the Service Trust Portal. Customers may use them in their own
  assessments if their deployment uses in-scope services.
- SOC reports end with a User Entity Responsibilities section: the controls your
  organization must operate for the provider's controls to be effective. Turn each into
  a row in your register.
- Azure Policy gives only a partial view of overall compliance; you remain responsible
  for engaging an assessor for your own controls.

## Applicability decisions

Record, with the name of the person who decided and the source:

- Which frameworks and laws apply, and to which systems (scope).
- Which controls are excluded and why (for example a Statement of Applicability for an
  ISMS).
- Which data categories are personal data or special categories (legal decides).

Claude should help structure these records and point to official sources, not make the
determination.

## NIST CSF 2.0 as an organizing layer

CSF 2.0 is outcome-based and maps to many other documents through NIST's informative
references (the NIST announcement mentions mappings to more than 50 documents, including
SP 800-53 Rev. 5). A common approach is to tag each internal control with its CSF
function and category, then use CSF profiles to report current versus target state to
leadership, while ISO/IEC 27001 or SOC 2 drive external assurance.
