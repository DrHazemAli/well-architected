# Workload landing zone (subscription) request

Fill in every field. The platform team uses these values as parameters for the subscription
vending pipeline. Fields marked * are required.

## Workload

| Field | Value |
|-------|-------|
| Workload name * | |
| Short name for resource naming (3–10 lowercase characters) * | |
| Business owner (name, email) * | |
| Technical owner (name, email) * | |
| Cost center / chargeback code * | |
| Business criticality * (High / Medium / Low) | |
| Data classification * (for example Public / General / Confidential / Highly confidential) | |
| Compliance requirements (for example PCI DSS, HIPAA, none) | |

## Environments

| Environment | Offer (Production / DevTest) | Region(s) | Monthly budget | Budget alert thresholds |
|-------------|------------------------------|-----------|----------------|-------------------------|
| prod | Production | | | 50%, 80%, 100% forecast |
| nonprod | DevTest (if eligible) | | | |

## Placement

| Question | Answer |
|----------|--------|
| Needs connectivity to on-premises or other corporate workloads? (yes → Corp) | |
| Internet-facing with no private connectivity needed? (yes → Online) | |
| Runs on Azure Local? (yes → Local) | |
| Experiment only, no production data? (yes → Sandbox) | |

## Networking (Corp workloads)

| Field | Value |
|-------|-------|
| Address space size needed (for example /24) | |
| Expected subnets and purpose | |
| Inbound internet exposure (none / via WAF) | |
| Outbound internet needs (destinations) | |
| Private endpoints needed for (Key Vault, SQL, Storage, …) | |

## Access

| Microsoft Entra group | Requested role | Scope | PIM eligible? |
|-----------------------|----------------|-------|---------------|
| | Reader | subscription | No |
| | Contributor | subscription | Yes |

Workload identities: list each application component that needs a managed identity and the
resources it must access.

## Approval

| Step | Approver | Date |
|------|----------|------|
| Business approval | | |
| Security review (if Confidential or higher) | | |
| Platform team | | |
