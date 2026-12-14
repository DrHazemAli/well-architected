# Authorization models and policy engines

## The three models

| | RBAC | ABAC | ReBAC |
|---|---|---|---|
| Decision input | The principal's roles | Attributes of principal, resource, action and context | Relationships between principal and resource (direct or through groups and hierarchy) |
| Typical rule | "approvers may approve invoices" | "approvers may approve invoices of their tenant under their limit" | "editors of a folder may edit the documents in it" |
| Strengths | Easy to explain and audit; maps to job functions | Expressive without new roles; handles tenant, region, time, amount | Natural for sharing, ownership, org trees; one model for many apps |
| Weak spots | Role explosion when attributes become roles; no object-level answer by itself | Rules get hard to audit without tests; attributes must be trustworthy | Needs relationship data kept in sync; checks are graph lookups |
| Where it lives | Role table plus `resource:action` grants | Policy code or an engine | A relationship store (Zanzibar-style service) |

In practice most systems combine them: coarse RBAC for job functions, object-level checks for
ownership and tenancy, and ABAC conditions for limits. The OWASP Authorization Cheat Sheet
recommends preferring ABAC and ReBAC for application development because RBAC alone does not
answer object-level and multi-tenant questions.

## Policy as code

Policy as code means the authorization rules live in versioned files, are reviewed like code,
have their own unit tests, and are evaluated by one engine whose decisions are logged.

| Option | What it is | Fits when |
|---|---|---|
| Policy class/function in the codebase | A module per resource (`InvoicePolicy.approve(user, invoice)`), like Laravel Policies | One service, rules close to the domain model |
| Open Policy Agent (OPA) | General-purpose engine; policies written in Rego | Many services and infrastructure (Kubernetes admission, gateways) share decisions |
| Cedar | Policy language from AWS, open source; used by Amazon Verified Permissions | You want an analysable language with RBAC and ABAC rules |
| OpenFGA, SpiceDB | ReBAC services inspired by Google's Zanzibar | Sharing, hierarchies and fine-grained per-object access across apps |
| Casbin | Library with ACL, RBAC and ABAC models in many languages | You want an embedded engine rather than a separate service |

Whatever you choose, keep three properties: deny by default when the engine is unreachable or the
policy errors; a test suite of expected allow and deny decisions; and decision logs with principal,
action, resource and the rule that matched.

## Enforcement points

- **Gateway:** coarse checks (is the caller allowed to call this API at all). Cannot see objects.
- **Service handler or middleware:** the main point; has the principal and loads the object.
- **Data access:** tenant scoping in every query (row-level security where the database offers it)
  as defence in depth, not as the only check.
- **Jobs, consumers, exports:** carry the principal (or a service identity with its own grants) and
  check again; asynchronous paths are where checks are most often forgotten.

## Writing the expected matrix

For each sensitive action, write at least:

1. one allow case for the role that should have it;
2. one deny case for the closest role that should not (clerk vs approver);
3. one deny case for a user holding two roles that together break separation of duties;
4. object-level cases in code tests: same role, other owner; same role, other tenant.

Items 1-3 go in the model file checked by `scripts/role_matrix.py`; item 4 needs tests against the
real policy code, because the role model has no notion of objects.
