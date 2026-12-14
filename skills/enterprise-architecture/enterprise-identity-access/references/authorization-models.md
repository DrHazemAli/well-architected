# Authorization models: RBAC, ABAC, ReBAC

Authentication says who the caller is. Authorization decides whether that caller can perform an
action on a particular resource.

## The models

| Model | Decision based on | Strengths | Weaknesses |
|-------|-------------------|-----------|------------|
| RBAC (role-based) | Roles assigned to the subject (admin, editor, approver) | Simple, auditable, maps to job functions | Role explosion for per-resource or contextual rules; weak with hierarchies, sharing, multitenancy |
| ABAC (attribute-based) | Attributes of subject, resource, action and environment (department, classification, region, time) | Fine-grained, few assignments, business-meaningful rules | Harder to answer "who can access X?"; attribute quality and freshness matter |
| PBAC (policy-based) | Centrally managed policies, separate from code; most ABAC systems are PBAC | Policies versioned and reviewed like code | Another system to run; latency if remote |
| ReBAC (relationship-based) | Relationships between subjects and objects and between objects (owner, member, parent folder) | Natural for sharing, hierarchies, multitenancy; can express RBAC and much of ABAC | Needs a relationship store kept in sync; new modelling skill |

ReBAC systems in the style of Google's Zanzibar store `object#relation@user` tuples and answer
*check* ("can user U view document D?") and reverse lookups ("which documents can U view?") by
traversing the relationship graph. OpenFGA is an open-source implementation of the Zanzibar model.

## Choosing

```text
Is access the same for all resources of a type, by job function?     -> RBAC
Does access depend on properties of the resource or the request?       -> ABAC (on top of RBAC)
Does access follow ownership, sharing, teams, folders or tenants?      -> ReBAC
Do auditors need "who can access X" answered quickly?                  -> RBAC or ReBAC (reverse lookup)
```

Most enterprise applications combine them: coarse RBAC from the IdP (app roles), fine-grained
rules in the application (ABAC conditions or ReBAC checks).

## Where to enforce

| Layer | Enforce | Example |
|-------|---------|---------|
| Gateway / edge | Authentication, token validity, coarse scope or role | API gateway rejects requests without `orders.read` |
| Service | Business authorization on the specific resource | Order service checks the caller belongs to the order's customer account |
| Data | Defence in depth | Row-level security keyed by tenant |
| Platform | Who can manage resources and read data planes | Azure RBAC with ABAC conditions on storage |

Rules:

- Never rely only on the gateway; the service that owns the resource makes the final decision.
- Deny by default; log every deny with the reason (without sensitive data).
- Keep authorization decisions testable: table-driven tests of (subject, action, resource) ->
  allow/deny.
- If you centralise decisions in a policy or relationship engine, design for its latency and
  availability (local caching, fail-closed vs fail-open decided per action in an ADR).

## RBAC with Microsoft Entra app roles

- Define app roles on the API's app registration; assign users, groups or applications.
- Assigned roles appear in the `roles` claim of the token; the API checks them.
- Always define a baseline role with no elevated permissions, and handle three cases: no `roles`
  claim, no assignment, multiple roles.
- Prefer app roles over raw group IDs in code; groups can overflow tokens (group overage) and
  group IDs are meaningless in code reviews.

## ABAC on Azure data planes

Azure ABAC adds **conditions** to Azure role assignments. Conditions only narrow what a role
grants; they cannot explicitly deny. Supported for role assignments with Blob Storage or Queue
Storage data actions. Example: a Storage Blob Data Reader assignment that allows reading only
blobs tagged `Project=Cascade`:

```text
(
  (
    !(ActionMatches{'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read'}
      AND NOT SubOperationMatches{'Blob.List'})
  )
  OR
  (
    @Resource[Microsoft.Storage/storageAccounts/blobServices/containers/blobs/tags:Project<$key_case_sensitive$>]
      StringEqualsIgnoreCase 'Cascade'
  )
)
```

Benefits: fewer role assignments (subscriptions have a role assignment limit), business-
meaningful rules, and combination with Privileged Identity Management for time-bound access.

## ReBAC model sketch

```text
model
  schema 1.1

type user

type team
  relations
    define member: [user]

type folder
  relations
    define owner: [user, team#member]
    define viewer: [user, team#member] or owner

type document
  relations
    define parent: [folder]
    define editor: [user] or owner from parent
    define viewer: [user] or editor or viewer from parent
```

(OpenFGA modelling language.) "Alice can view the document because she is a member of a team
that owns its parent folder" becomes a graph traversal rather than a role.

## Privileged access

- Separate admin identities from daily-use identities for high-privilege roles.
- Just-in-time elevation with approval and time limits; record the justification.
- Break-glass accounts: few, monitored, excluded only where necessary, tested regularly.
- Review privileged role assignments at least quarterly.
