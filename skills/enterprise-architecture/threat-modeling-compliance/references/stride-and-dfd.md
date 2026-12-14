# Data-flow diagrams and STRIDE

Deep reference for the `threat-modeling-compliance` skill. Based on the OWASP Threat
Modeling Cheat Sheet and the Microsoft Threat Modeling Tool documentation.

## The four questions

1. **What are we working on?** Scope, DFD, assets, assumptions.
2. **What can go wrong?** Threat identification (STRIDE, privacy methods, attack trees).
3. **What are we going to do about it?** Responses and mitigations.
4. **Did we do a good enough job?** Review and validation.

## DFD elements

| Element | Drawn as (Microsoft tool) | Examples |
|---------|---------------------------|----------|
| External entity (outside entity / interactor) | Square | User, partner system, identity provider |
| Process | Circle | Web app, API, function, worker |
| Data store | Two parallel lines | Database, blob storage, cache, queue at rest, log store |
| Data flow | Arrow | HTTPS call, message, file transfer, replication |
| Trust boundary | Red dotted line | Internet/edge, virtual network, tenant, subscription, admin plane, third-party boundary |

Guidelines:

- Draw trust boundaries wherever the level of trust, privilege or ownership changes.
  Cloud systems add boundaries for the provider's control plane and shared
  responsibility.
- Label every flow with protocol, authentication method and the highest data
  classification it carries.
- Include management and operations paths: admin portals, CI/CD deployment identities,
  break-glass accounts, backup and restore, support access.
- Include asynchronous paths: queues, event streams, scheduled exports.
- One context-level diagram plus detail diagrams for high-risk areas beats one
  unreadable diagram.

## STRIDE

| Threat | Definition (Microsoft tool page) | Property it violates |
|--------|----------------------------------|----------------------|
| Spoofing | Illegally accessing and using another user's authentication information | Authentication |
| Tampering | Malicious modification of data, at rest or in transit | Integrity |
| Repudiation | Denying an action when the system cannot prove otherwise | Non-repudiation |
| Information disclosure | Exposure of information to people without access | Confidentiality |
| Denial of service | Denying service to valid users | Availability |
| Elevation of privilege | An unprivileged user gains privileged access | Authorization |

### STRIDE per element (common heuristic)

Use this to decide which categories to consider first for each element; it is a prompt,
not a limit.

| Element | Usually relevant |
|---------|------------------|
| External entity | S, R |
| Process | S, T, R, I, D, E |
| Data store | T, I, D (R when the store holds audit logs) |
| Data flow | T, I, D |

Pay most attention to flows and processes at trust boundaries.

## Typical threats and mitigations by category

| Category | Example threat | Example mitigations |
|----------|----------------|---------------------|
| Spoofing | Stolen token reused from another device | Short-lived tokens, sender-constrained tokens where supported, conditional access, MFA |
| Tampering | Message altered between services | TLS, message signing, integrity checks on files, immutable storage for evidence |
| Repudiation | Admin deletes records and denies it | Centralized, tamper-resistant audit logs with user identity and time; separation of log admin from system admin |
| Information disclosure | Over-broad storage access via shared keys | Identity-based access, private endpoints, encryption, least privilege, data minimisation |
| Denial of service | Unbounded request rates exhaust a backend | Rate limiting at the gateway, autoscaling with caps, queue-based load levelling |
| Elevation of privilege | Pipeline identity can change its own permissions | Least-privilege deployment identities, separate identities per environment, PIM-style just-in-time elevation |

## Privacy threats

When personal data is processed, STRIDE under-covers harms such as linkability,
identifiability and unawareness. OWASP lists LINDDUN as a privacy-focused method. At a
minimum, for each personal data flow ask: is it necessary for the stated purpose
(minimisation), how long is it kept (storage limitation), who can link it to a person,
and can the person be informed and exercise their rights.

## Other methods

OWASP mentions attack trees, PASTA, OCTAVE and VAST. Choose a method only when it fits
the scope; STRIDE on a DFD is the common default for application and cloud designs.

## Rating and responding

- Rank threats by likelihood and impact; record fix effort separately so cheap fixes for
  moderate threats are not starved.
- Responses (OWASP):
  - **Mitigate** — reduce likelihood or impact with controls.
  - **Eliminate** — remove the feature or component that causes the threat.
  - **Transfer** — shift responsibility to another party; this does not reduce
    likelihood or impact, so document the residual risk.
  - **Accept** — when no other option fits business needs; record why and who accepted.
- Write mitigations as testable requirements, and say how they will be tested.

## Microsoft Threat Modeling Tool workflow

1. Choose a template: **Azure Threat Model Template** (Azure-specific stencils, threats
   and mitigations) or **SDL TM Knowledge Base** (generic). Custom templates are possible.
2. **Create a Model** and draw the DFD with the stencils.
3. Switch to the analysis view to see generated STRIDE threats. Each has Title,
   Category, Description, Interaction and Priority in **Threat Properties**; adjust
   Priority to your bug bar and add justification.
4. Set **Status** per threat: Not Started, Needs Investigation, Not Applicable,
   Mitigated.
5. **Reports → Create Full Report** to share for review.

Generated threats are prompts. Remove irrelevant ones with a justification, and add
threats the template does not know about (business logic abuse, insider scenarios).

## Review and validation questions (OWASP)

- Does the DFD match the real system?
- Have all threats been identified for boundary-crossing flows?
- Are responses agreed by the people who own the risk?
- Can each mitigation be tested, and has it been?

## When to revisit

- New external dependency, new data class, new trust boundary or identity path.
- Major change in deployment model (for example moving to multi-region or multi-tenant).
- After a security incident or a penetration test finding.
- On a fixed cadence for critical systems even if nothing obvious changed.
