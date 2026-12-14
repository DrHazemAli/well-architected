# Evidence, audit readiness and policy as code

Deep reference for the `threat-modeling-compliance` skill. Based on Carl Nygard's
"Compliance in a DevOps Culture" (martinfowler.com) and Microsoft Learn pages on Azure
Policy as code and Defender for Cloud regulatory compliance.

## Principles for audit readiness

1. **Embed compliance checks in the delivery pipeline.** Fitness functions (for example
   open-port checks, supply chain validation, coverage thresholds) run as pipeline
   steps; manual gates only where automation is impractical.
2. **Store evidence in a system of record.** Pipelines write evidence automatically.
   Evidence gathered elsewhere should be signed so its provenance can be verified.
3. **Externalize validation as policy as code.** Policies change independently of
   pipelines and can be re-run against stored evidence.
4. **Pipeline logs are the audit trail** of which checks ran and their results.
5. **Avoid approval theatre.** Manual approvals by people who do not understand the
   change add delay without adding security. Peer review by someone who does (or
   recorded pair programming) can meet the same intent.
6. **Expect sampling.** Auditors usually test a random sample. Make any sample easy to
   trace from requirement to control to evidence.

## Evidence catalogue

| Control type | Good evidence | Weak evidence |
|--------------|---------------|---------------|
| Change management | Pull request records with reviewer, pipeline run IDs, deployment logs | Screenshots of a ticket |
| Access control | Identity provider configuration exports, conditional access policies as code, access review records | A list typed into a spreadsheet |
| Configuration baselines | Policy compliance state over time, IaC in Git | Point-in-time portal screenshots |
| Vulnerability management | Scanner results with timestamps, remediation work items with SLA tracking | Statements that scans happen |
| Logging and monitoring | Alert rule definitions in Git, incident records linked to alerts | Dashboard screenshot |
| Backup and recovery | Restore test reports with dates and results | Backup job configuration only |
| Threat modeling | Versioned threat model and linked mitigation items | A slide deck |

Set retention for evidence to cover the audit period plus margin agreed with your
auditors.

## Azure Policy as code workflow

Repository layout recommended by Microsoft Learn (one folder per policy or initiative):

```text
policies/
  require-classification-tag/
    policy-v1.json                 # full definition
    policy-v1.parameters.json      # properties.parameters
    policy-v1.rules.json           # properties.policyRule
    assign.prod.json               # an assignment
    exemptions.prod/
      legacy-rg.json               # an exemption for that assignment
initiatives/
  org-baseline/
    policyset-v1.json
    policyset-v1.definitions.json
    policyset-v1.parameters.json
```

Workflow:

1. Author or change definitions in Git; a reviewed pull request is the only path to
   Azure. Restrict write permission on policy resources to the deployment identity.
2. Deploy policy definitions before the initiatives that depend on them.
3. Test: assign to a non-production scope with enforcement mode disabled. Creation and
   updates are not blocked, but existing resources are still audited. Test compliant,
   non-compliant and edge-case resources (for example a missing property).
4. Evaluate compliance with the Azure Policy SDK, a pipeline task or Azure Resource
   Graph; look for false positives and false negatives.
5. Remediate: for `deployIfNotExists` or `modify` effects, grant the assignment's
   managed identity the required role, run a remediation task, and verify the task
   succeeded, compliance updated and resource properties changed.
6. Enforce: enable enforcement in test first, then widen scope environment by
   environment to production.
7. Evaluate policy in application and infrastructure deployments too, and fail
   deployments that create non-compliant resources.

Store exemptions in Git with an owner, reason and expiry, and review them like risk
acceptances.

A starter definition is in `assets/policy-require-classification-tag.json`.

## Framework mapping in Azure

- **Azure Policy regulatory compliance:** built-in initiatives map policy definitions to
  controls of a standard, grouped by control and compliance domain, with responsibility
  marked Customer, Microsoft or Shared. The feature is documented as preview.
- **Defender for Cloud regulatory compliance dashboard:** standards contain controls,
  each a group of recommendations, continuously assessed. The default standard for Azure
  is the Microsoft cloud security benchmark; others can be added (the page lists, among
  others, ISO/IEC 27001:2022, SOC 2, NIST SP 800-53 R5.1.1, NIST CSF v2.0, PCI DSS
  v4.0.1, HIPAA and CIS; availability varies by cloud). Controls that cannot be assessed
  automatically appear greyed out and must be verified another way. You can download
  reports, build custom queries and track compliance over time.
- **Provider attestations:** download Microsoft's ISO certificates and SOC reports
  (including bridge letters between report periods) from the Service Trust Portal.

## Audit readiness timeline (suggested)

| When | Activity |
|------|----------|
| Continuously | Pipelines and policy produce evidence; exceptions tracked |
| Monthly | Control owners review failing controls and open exceptions |
| Quarterly | Access reviews; internal sample test of a few controls end to end |
| Before audit period | Confirm scope, control register, evidence locations and owners with the auditor |
| During audit | One coordinator; answer from the evidence store; record requests and responses |
| After audit | Remediation plan for findings, each a work item with owner and date |
