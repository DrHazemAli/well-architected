# Security pillar: checklist and trade-offs

Goal: protect confidentiality, integrity and availability. Design principles: **Plan your security
readiness**, **Design to protect confidentiality**, **Design to protect integrity**, **Design to
protect availability**, **Sustain and evolve your security posture**. The pillar applies Zero Trust:
verify explicitly, use least-privilege access, assume breach.

Paraphrased from the
[Security design review checklist](https://learn.microsoft.com/azure/well-architected/security/checklist).

## Checklist (SE:01–SE:12)

| Code | Recommendation (paraphrased) | What to look for | Guide |
|------|------------------------------|------------------|-------|
| SE:01 | Set a security baseline aligned to compliance, industry standards and platform guidance; measure against it regularly. | A named baseline (for example Microsoft cloud security benchmark), Defender for Cloud regulatory compliance view, secure score trend. | [Baseline](https://learn.microsoft.com/azure/well-architected/security/establish-baseline) |
| SE:02 | Build a secure development lifecycle into the SDLC. | Threat modeling, code and dependency scanning, secret scanning, signed artifacts. | [SDL](https://learn.microsoft.com/azure/well-architected/security/secure-development-lifecycle) |
| SE:03 | Classify data and systems with sensitivity labels and let classification drive design. | Data inventory with classification; controls stronger for higher classes. | [Classification](https://learn.microsoft.com/azure/well-architected/security/data-classification) |
| SE:04 | Create deliberate segmentation and perimeters across networks, roles, workload identities and resource organization. | Separate subscriptions/resource groups per environment, separate identities per component, network segmentation. | [Segmentation](https://learn.microsoft.com/azure/well-architected/security/segmentation) |
| SE:05 | Apply strict, conditional, auditable IAM to users, team members and components; grant only what is needed; use modern standards; restrict and audit non-identity access. | Entra ID auth everywhere, managed identities, least-privilege RBAC, PIM, local auth/keys disabled where possible. | [IAM](https://learn.microsoft.com/azure/well-architected/security/identity-access) |
| SE:06 | Isolate, filter and control ingress and egress traffic with defense in depth for east-west and north-south flows. | Private endpoints, NSGs, WAF, Azure Firewall egress control, public network access disabled on PaaS. | [Networking](https://learn.microsoft.com/azure/well-architected/security/networking) |
| SE:07 | Encrypt data with modern standards; scope encryption to classification; prefer native platform encryption. | TLS 1.2+, encryption at rest, customer-managed keys where classification requires. | [Encryption](https://learn.microsoft.com/azure/well-architected/security/encryption) |
| SE:08 | Harden all components by reducing surface area and tightening configuration. | Disabled FTP/basic auth/remote debugging, minimal images, patched OS, unused endpoints removed. | [Hardening](https://learn.microsoft.com/azure/well-architected/security/harden-resources) |
| SE:09 | Protect application secrets: hardened storage, restricted and audited access, regular and emergency rotation. | Key Vault with RBAC, no secrets in code or pipelines, rotation runbook. | [Secrets](https://learn.microsoft.com/azure/well-architected/security/application-secrets) |
| SE:10 | Monitor holistically with modern threat detection integrated with the platform and SecOps. | Defender for Cloud plans enabled, logs to SIEM (for example Microsoft Sentinel), alert triage path. | [Threat monitoring](https://learn.microsoft.com/azure/well-architected/security/monitor-threats) |
| SE:11 | Test comprehensively: prevent issues, validate prevention and test detection. | Penetration tests, DAST, attack simulation, detection tests. | [Testing](https://learn.microsoft.com/azure/well-architected/security/test) |
| SE:12 | Define and test incident response procedures from local issues to DR, with clear ownership. | IR playbooks, contacts, drills, break-glass procedure. | [Incident response](https://learn.microsoft.com/azure/well-architected/security/incident-response) |

For implementation details on Azure (managed identities, Key Vault, private endpoints, Defender for
Cloud), use `azure-identity-security`.

## Trade-offs (from Microsoft's security trade-offs page)

| Against | Trade-off |
|---------|-----------|
| Reliability | Misconfigured network rules, identity or RBAC can cause outages; security components (firewalls, identity providers, certificate checks) become critical dependencies; encryption and delayed access can lengthen recovery; secret and certificate rotation can cause transient failures. An egress firewall can cause SNAT port exhaustion. |
| Cost | Segmentation lowers density; SIEM, firewalls, DDoS protection and HSMs add cost; some features need premium SKUs; security logs are high volume and retained longer; patching, training and audits cost time. |
| Operational Excellence | Security logs can drown out other signals; data masking creates observability gaps; approval gates slow delivery; finer-grained roles are harder to manage. |
| Performance Efficiency | Inspection, per-call verification, encryption and logging add latency and CPU; segmentation adds hops; misordered firewall rules or missing scanner exclusions slow things down. |

Source: [Security trade-offs](https://learn.microsoft.com/azure/well-architected/security/tradeoffs).

## Questions to ask the team

1. Which identities (human and workload) can change production, and is that access standing or just-in-time?
2. Where are secrets stored, and how fast can you rotate one in an emergency?
3. Which PaaS endpoints are reachable from the internet, and why?
4. Who receives Defender for Cloud alerts, and what is the response time?
5. When was the incident response plan last exercised?
