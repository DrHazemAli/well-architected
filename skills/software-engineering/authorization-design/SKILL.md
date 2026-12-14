---
name: authorization-design
description: >-
  Designs and reviews application authorization: choosing RBAC, ABAC or ReBAC, deny by default,
  object-level checks against broken object level authorization (BOLA/IDOR), tenant scoping,
  separation of duties, policy as code and authorization tests, with a deterministic checker that
  computes effective role permissions with inheritance and fails on wrong expected allow/deny
  cases, inheritance cycles, typos in grants and separation-of-duties conflicts. Use when the user
  asks about permissions, roles, RBAC, ABAC, ReBAC, access control, "who can do what", IDOR, BOLA,
  policies, gates, OPA, Cedar, OpenFGA, Zanzibar, maker-checker or multi-tenant data isolation.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "authorization, access control, rbac, abac, rebac, bola, idor, deny by default, separation of duties, policy as code, multi-tenancy"
---

# Authorization Design

Authentication says who is calling; authorization decides what they may do to which object, on
every request. Good authorization is a small, central, testable decision ("may principal P do
action A on resource R?") that denies by default, checks the specific object (owner, tenant,
relationship), lives on the server, and has a written matrix of expected allow and deny cases
that CI enforces. Most real breaches here are not exotic: an endpoint that checks the role but not
whose record it is.

## When to use

- Designing roles and permissions for a new product, or cleaning up role sprawl.
- Adding an endpoint that reads or changes a record identified by an ID from the client.
- Introducing multi-tenancy, sharing, delegation or approval workflows (maker-checker).
- Choosing a policy engine or moving checks out of scattered `if` statements.

## When not to use

- Sign-in, sessions, tokens and MFA: use `security-practices` or `enterprise-identity-access`.
- Workforce identity, SSO, provisioning and directory groups: use `enterprise-identity-access`.
- Tenant isolation at the infrastructure and data-partitioning level: use `multi-tenancy-architecture`.
- Authorization for LLM agents and tool calls: use `ai-application-security`.

## Core principles

1. **Deny by default.** Anything not explicitly granted is refused, including new endpoints and new
   actions. Configure this explicitly rather than trusting a framework default.
2. **Check the object, not just the endpoint.** Every function that loads a record from a
   client-supplied ID must check that this principal may act on this record (OWASP API1:2023, BOLA).
   Unpredictable IDs help but are not a control.
3. **Validate on every request, on the server.** Never rely on hidden buttons or client checks;
   check at the service (or gateway) for every request, including static files and exports.
4. **Centralise the decision, distribute the enforcement.** One policy function or engine answers
   "allow or deny"; controllers, queries and jobs call it. Scattered ad-hoc checks drift.
5. **Pick the model for the question.** RBAC answers "what can this job function do"; ABAC adds
   conditions (tenant, amount, time, device); ReBAC answers "how is this user related to this
   object" (owner, member, shared-with). Most products need RBAC plus object checks; OWASP
   recommends preferring ABAC/ReBAC for application-level, object-level decisions.
6. **Least privilege and separation of duties.** Grant the minimum; no single role or user should
   both create and approve, or approve and pay. Review grants periodically for privilege creep.
7. **Fail closed and quietly.** On error, deny. For objects the caller may not see, answer as if the
   object did not exist (404), so IDs cannot be probed; log the denial with who, what and why.
8. **Authorization is tested like business logic.** Keep a matrix of expected allow and deny cases,
   including cross-tenant and other-user cases, and fail the build when it changes unexpectedly.

## Workflow

1. **List resources and actions** the system checks (`invoice:read`, `invoice:approve`), not UI
   screens. Every endpoint, job and export maps to at least one.
2. **Define roles from job functions** with inheritance only where one role is a strict superset of
   another. Declare separation-of-duties sets (maker-checker) explicitly.
3. **Write the expected matrix** as allow and deny cases in the format of
   `assets/examples/roles-invoicing.yaml`, including deny cases for every sensitive action.
4. **Run the checker:** `python3 scripts/role_matrix.py roles.yaml --forbid-wildcard`
   (or `wa check run authorization-design role-matrix -- roles.yaml`). Fix every FAIL; a WARN needs
   a fix or a written reason (for example a documented break-glass admin).
5. **Add object-level rules** in code or a policy engine: tenant scope in every query, ownership or
   relationship checks, attribute conditions such as approval limits.
6. **Enforce centrally.** One `authorize(principal, action, resource)` entry point (middleware,
   policy class, gateway plug-in); return 404 for unreadable objects, 403 for visible but
   forbidden actions; log denials.
7. **Test both layers.** The role matrix in CI via `role_matrix.py`; object-level rules with unit
   tests per policy and integration tests that call endpoints as another user and another tenant.
8. **Re-run on every change** to roles, permissions or endpoints, and review grants on a schedule.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Access depends only on job function (support reads tickets) | RBAC | Simple to audit; roles map to the org chart |
| Access depends on properties (tenant, region, amount, time) | ABAC conditions on top of roles | Avoids a role per combination (role explosion) |
| Access follows sharing, ownership, folders or org hierarchy | ReBAC (relationship tuples, Zanzibar-style: OpenFGA, SpiceDB) | Relationships are the data; inheritance through hierarchy is natural |
| Many services need the same decisions | Policy as code in an engine (OPA/Rego, Cedar) with tests | One reviewed, versioned policy; decisions are logged |
| One service, a few rules | A policy class or function per resource in the codebase | An engine adds operations cost without benefit |
| A super-user is needed | Time-bound break-glass role with alerts, not a permanent `*` | A wildcard silently gains every permission added later |
| A user may not see a record | 404 Not Found | 403 confirms the ID exists |
| A record ID comes from the client | Scope the query by tenant and check ownership before use | This is the BOLA/IDOR failure point |

## Examples

### Object-level check in the query (Python)

```python
def get_invoice(db, who, invoice_id):
    row = db.execute(
        "SELECT id, owner_id, amount FROM invoices WHERE id = ? AND tenant_id = ?",
        (invoice_id, who.tenant_id),                # tenant scope is part of the lookup
    ).fetchone()
    if row is None:
        raise NotFound(invoice_id)
    if row[1] != who.user_id and "approver" not in who.roles:
        raise NotFound(invoice_id)                  # deny by default, same answer as "missing"
    return {"id": row[0], "owner_id": row[1], "amount": row[2]}
```

Run against an in-memory SQLite table, Alice reads her own invoice, gets "not found" for Bob's,
an approver from tenant `t1` gets "not found" for a `t2` invoice, and can read Bob's.

### Attribute conditions (Go)

```go
func CanApprove(u User, inv Invoice) (bool, string) {
	switch {
	case u.Tenant != inv.Tenant:
		return false, "other tenant"
	case !u.Roles["approver"]:
		return false, "not an approver"
	case u.ID == inv.CreatedBy:
		return false, "maker cannot be checker"
	case inv.Amount > u.ApprovalLimit:
		return false, "over approval limit"
	}
	return true, "ok"
}
```

### Relationship check (TypeScript)

```typescript
type Relation = "owner" | "editor" | "viewer";
const implied: Record<Relation, Relation[]> = {
  owner: ["owner"], editor: ["owner", "editor"], viewer: ["owner", "editor", "viewer"],
};

function check(user: string, relation: Relation, object: string): boolean {
  return tuples.some((t) => {
    if (t.object !== object || !implied[relation].includes(t.relation)) return false;
    if (t.subject === user) return true;
    const [group, rel] = t.subject.split("#");
    return rel === "member" && (groups[group] ?? []).includes(user);
  }); // no matching tuple -> deny
}
```

With `doc:roadmap` owned by Alice and viewable by `group:eng#member`, Alice may edit, Bob (in
`eng`) may view but not edit, and Eve may do nothing. In production, use a ReBAC service rather
than this loop; the model is the same.

### The Laravel lens

Laravel separates the same concerns: **Gates** are closures for actions that are not tied to a
model, **Policies** are classes that group the rules for one model (`update(User $user, Post $post)`
checks the object), and checks such as `$user->can('update', $post)` call them. A `Gate::before`
callback that returns `true` for administrators is the framework form of a wildcard role: convenient,
and exactly what `--forbid-wildcard` asks you to justify.

### Checking the role model

```text
$ python3 scripts/role_matrix.py assets/examples/roles-drifted.yaml
FAIL: invoicing-drifted: 3/5 cases as expected, 5 fail, 7 warn
effective permissions (7 declared):
  role admin: ALL
  role approver: invoice:approve, invoice:read, invoice:void, payment:read
  ...
[FAIL] case-mismatch: cases[2]: role clerk invoice:approve: expected allow, got deny (the typo hides this)
[FAIL] case-mismatch: cases[3]: role approver invoice:void: expected deny, got allow (void should stay with clerks)
[FAIL] inheritance-cycle: approver -> team-lead -> approver: roles inherit from each other in a loop
[FAIL] sod-conflict: user carol: holds all of invoice:approve, invoice:create (maker-checker) through roles approver, clerk
[FAIL] undeclared-permission: role clerk: grant 'invoice:aprove' matches no declared permission (typo?)
[WARN] sod-conflict: role admin: holds all of invoice:approve, invoice:create (maker-checker) — exempt, document the compensating control
[WARN] untested-role: role auditor: no case exercises this role
...
[WARN] wildcard-admin: role admin: grants every permission, including ones added later; prefer explicit grants plus a break-glass procedure
```

Carol's conflict comes from two harmless-looking roles combined; checking roles one at a time
would miss it.

## Patterns and anti-patterns

```text
✅ Do: SELECT ... WHERE id = ? AND tenant_id = ? and then check ownership or relationship.
❌ Don't: SELECT ... WHERE id = ? and trust that the UI only shows the caller's IDs.

✅ Do: authorize(principal, "invoice:approve", invoice) in one place, called by every entry point.
❌ Don't: if user.is_admin or user.id == 7 sprinkled across controllers and jobs.

✅ Do: return 404 for objects the caller may not read; log the denial.
❌ Don't: return 403 "you do not own invoice 123", which confirms that invoice 123 exists.

✅ Do: explicit grants plus a time-bound, alerted break-glass role.
❌ Don't: a permanent admin role with "*", which inherits every permission added next year.

✅ Do: deny cases in the test matrix (other user, other tenant, maker approving own work).
❌ Don't: only test that the happy path is allowed.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `role-matrix` | `python3 scripts/role_matrix.py MODEL.yaml [--forbid-wildcard] [--json]` | Effective permissions per role and user with inheritance; every expected allow/deny case holds; no inheritance cycles, typo grants or separation-of-duties conflicts; flags wildcard roles, unused permissions and untested roles | That the code enforces this model, or anything about object-level rules (owner, tenant, relationship, attributes); those need unit tests per policy and integration tests as another user and tenant |

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input (bad structure, unknown role or user).
Keep the model file next to the code that enforces it, and generate it from the same source if you
can, so the two cannot drift.

## Checklist

- [ ] `role_matrix.py --forbid-wildcard` passes, or each WARN has a written reason.
- [ ] Every endpoint, job and export maps to a declared `resource:action`.
- [ ] Every lookup by client-supplied ID is scoped by tenant and checked for ownership or relationship.
- [ ] Unreadable objects return 404; denials are logged with principal, action and resource.
- [ ] Separation-of-duties sets are declared and hold for users with several roles.
- [ ] Integration tests call each sensitive endpoint as another user and another tenant and expect denial.
- [ ] Grants are reviewed on a schedule; break-glass access is time-bound and alerted.

## Sharp edges

- **Role-only checks on object endpoints** — symptom: any clerk can read any invoice by changing
  the ID. Cause: the endpoint checks `invoice:read` but not whose invoice. Fix: tenant-scoped query
  plus an ownership or relationship check.
- **Checks in list endpoints only** — symptom: lists are filtered but `GET /items/{id}`, exports,
  webhooks or GraphQL resolvers are not. Fix: enforce in the data-access path all of them share.
- **Background jobs bypass authorization** — symptom: a job acts on data the requester could not
  touch. Fix: carry the principal into the job and authorize there too.
- **Role explosion** — symptom: `approver-eu-under-10k`. Cause: attributes encoded as roles. Fix:
  keep roles coarse and move the attribute into an ABAC condition.
- **Cached decisions outlive revocation** — symptom: a removed user still has access for minutes.
  Fix: short cache lifetimes, or invalidate on role and relationship changes.
- **Inheritance surprises** — symptom: a role gains a permission nobody granted it. Cause: a parent
  role changed. Fix: the effective-permissions listing from `role_matrix.py`, reviewed in the PR.

## Related skills

- `security-practices` — OWASP Top 10, authentication and secure coding (original skill).
- `enterprise-identity-access` — workforce identity, SSO and provisioning.
- `multi-tenancy-architecture` — tenant isolation across data and infrastructure.
- `ai-application-security` — authorization for agents and tool calls.
- `test-architecture` — where authorization tests sit in the test suite.

## Reference files

| File | Read it when |
|---|---|
| [references/models-and-engines.md](references/models-and-engines.md) | You compare RBAC, ABAC and ReBAC in depth, or choose a policy engine |
| [assets/examples/roles-invoicing.yaml](assets/examples/roles-invoicing.yaml) | You write a role model with expected cases for the checker |

## Sources

- [OWASP API Security Top 10 2023, API1 Broken Object Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/) — object-level checks in every function that uses a client-supplied ID, random IDs as a complement, tests that block deployment.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) — least privilege, deny by default, validate on every request, prefer ABAC/ReBAC over RBAC, server-side checks, exit safely, logging, unit and integration tests for authorization.
- [OpenFGA, Concepts overview](https://openfga.dev/docs/fga.md) — open-source ReBAC system inspired by Google's Zanzibar, owned by the CNCF; conditional and contextual tuples for some ABAC cases.
