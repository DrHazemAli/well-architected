#!/usr/bin/env python3
"""Compute effective permissions of an RBAC role model and check it against expected decisions.

Usage:
    python3 scripts/role_matrix.py MODEL.yaml [--forbid-wildcard] [--json]

Input: a YAML (or JSON) file:

    name: invoicing
    permissions:                     # every permission the system checks, as resource:action
      - invoice:read
      - invoice:create
      - invoice:approve
    roles:
      viewer:  {grants: [invoice:read]}
      clerk:   {inherits: [viewer], grants: [invoice:create]}
      approver: {inherits: [viewer], grants: [invoice:approve]}
      admin:   {grants: ["*"]}        # patterns: "*", "invoice:*", "*:read"
    users:                           # optional: role assignments, for SoD across roles
      alice: [clerk]
    separation_of_duties:            # optional: sets no single role or user may hold together
      - name: maker-checker
        permissions: [invoice:create, invoice:approve]
        exempt: [admin]              # optional: documented exceptions (reported as WARN)
    cases:                           # expected decisions; deny is the default for anything not granted
      - {role: clerk, permission: invoice:approve, expect: deny}
      - {user: alice, resource: invoice, action: create, expect: allow}

Model (role-based access control with deny by default):
  * effective(role) = own grants U effective(each inherited role), following inheritance
    transitively; a role is never visited twice, so cycles terminate (and are reported).
  * a pattern matches resource:action when each part is equal or "*"; "*" alone matches all.
  * decision(subject, permission) = allow if any pattern in the subject's effective grants matches,
    otherwise deny. A user's grants are the union of their roles' effective grants.
  The model has no explicit deny rules and no object or attribute conditions: object-level checks
  (owner, tenant, relationship) belong in code or a policy engine and need their own tests.

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL case-mismatch          an expected allow/deny case disagrees with the computed decision.
  FAIL inheritance-cycle      roles inherit from each other in a loop.
  FAIL undeclared-permission  a grant names (or a resource/action pattern matches) no declared
                              permission: usually a typo that silently grants nothing.
  FAIL sod-conflict           a role (or a user through several roles) holds every permission of a
                              separation-of-duties set; WARN instead when the role or user is exempt.
  WARN wildcard-admin         a role grants "*" (FAIL with --forbid-wildcard).
  WARN unused-permission      a declared permission that no role grants by name or by a
                              resource/action pattern ("*" alone does not count).
  WARN untested-role          a role that no case exercises (directly, or through a user).

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input (bad structure, unknown role
or user referenced).
Deterministic: standard library plus PyYAML for YAML input; everything is sorted; no clock or network.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "role-matrix"
PERM_RE = re.compile(r"^[A-Za-z0-9_.\-/*]+:[A-Za-z0-9_.\-/*]+$")


class InputProblem(Exception):
    pass


def load(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    else:
        try:
            import yaml  # PyYAML, only needed for YAML input
        except ImportError as exc:
            raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
        try:
            data = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            raise InputProblem(f"{path} is not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem("the file must contain a mapping with 'permissions' and 'roles'")
    return data


def str_list(value, label: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise InputProblem(f"{label} must be a list of non-empty strings")
    return value


def check_perm(value: str, label: str, pattern: bool) -> str:
    if pattern and value == "*":
        return value
    if not PERM_RE.match(value) or (not pattern and "*" in value):
        kind = "a pattern like invoice:read, invoice:* or *" if pattern else "resource:action"
        raise InputProblem(f"{label} '{value}' must be {kind}")
    return value


def matches(pattern: str, permission: str) -> bool:
    if pattern == "*":
        return True
    p_res, p_act = pattern.split(":", 1)
    res, act = permission.split(":", 1)
    return p_res in ("*", res) and p_act in ("*", act)


def parse(data: dict) -> dict:
    permissions = sorted(set(check_perm(p, "permissions[]", False) for p in str_list(data.get("permissions"), "permissions")))
    if not permissions:
        raise InputProblem("'permissions' must list at least one resource:action")
    raw_roles = data.get("roles")
    if not isinstance(raw_roles, dict) or not raw_roles:
        raise InputProblem("'roles' must be a non-empty mapping of role name to {grants, inherits}")
    roles = {}
    for name in sorted(raw_roles, key=str):
        body = raw_roles[name] if raw_roles[name] is not None else {}
        if not isinstance(body, dict):
            raise InputProblem(f"roles.{name} must be a mapping")
        roles[str(name)] = {
            "grants": sorted(set(check_perm(g, f"roles.{name}.grants[]", True) for g in str_list(body.get("grants"), f"roles.{name}.grants"))),
            "inherits": sorted(set(str_list(body.get("inherits"), f"roles.{name}.inherits"))),
        }
    for name, body in roles.items():
        for parent in body["inherits"]:
            if parent not in roles:
                raise InputProblem(f"roles.{name} inherits unknown role '{parent}'")
    raw_users = data.get("users") or {}
    if not isinstance(raw_users, dict):
        raise InputProblem("'users' must map user names to lists of roles")
    users = {}
    for user in sorted(raw_users, key=str):
        assigned = sorted(set(str_list(raw_users[user], f"users.{user}")))
        for role in assigned:
            if role not in roles:
                raise InputProblem(f"users.{user} has unknown role '{role}'")
        users[str(user)] = assigned
    sod = []
    for index, raw in enumerate(data.get("separation_of_duties") or [], 1):
        if not isinstance(raw, dict):
            raise InputProblem(f"separation_of_duties[{index}] must be a mapping")
        perms = sorted(set(check_perm(p, f"separation_of_duties[{index}].permissions[]", False)
                           for p in str_list(raw.get("permissions"), f"separation_of_duties[{index}].permissions")))
        if len(perms) < 2:
            raise InputProblem(f"separation_of_duties[{index}] needs at least two permissions")
        exempt = sorted(set(str_list(raw.get("exempt"), f"separation_of_duties[{index}].exempt")))
        for who in exempt:
            if who not in roles and who not in users:
                raise InputProblem(f"separation_of_duties[{index}].exempt names unknown role or user '{who}'")
        sod.append({"name": str(raw.get("name") or f"rule-{index}"), "permissions": perms, "exempt": exempt})
    cases = []
    for index, raw in enumerate(data.get("cases") or [], 1):
        label = f"cases[{index}]"
        if not isinstance(raw, dict):
            raise InputProblem(f"{label} must be a mapping")
        role, user = raw.get("role"), raw.get("user")
        if (role is None) == (user is None):
            raise InputProblem(f"{label} needs exactly one of role or user")
        if role is not None and role not in roles:
            raise InputProblem(f"{label} names unknown role '{role}'")
        if user is not None and user not in users:
            raise InputProblem(f"{label} names unknown user '{user}'")
        if raw.get("permission") is not None:
            permission = str(raw["permission"])
        elif raw.get("resource") is not None and raw.get("action") is not None:
            permission = f"{raw['resource']}:{raw['action']}"
        else:
            raise InputProblem(f"{label} needs permission, or resource and action")
        check_perm(permission, f"{label}.permission", False)
        expect = raw.get("expect")
        if expect not in ("allow", "deny"):
            raise InputProblem(f"{label}.expect must be allow or deny")
        subject = f"role {role}" if role is not None else f"user {user}"
        cases.append({"index": index, "role": role, "user": user, "subject": subject,
                      "permission": permission, "expect": expect, "note": str(raw.get("note") or "")})
    if not cases:
        raise InputProblem("'cases' must list at least one expected allow/deny decision")
    return {"name": str(data.get("name") or "role model"), "permissions": permissions, "roles": roles,
            "users": users, "sod": sod, "cases": cases}


def find_cycles(roles: dict) -> list[list[str]]:
    cycles: set[tuple[str, ...]] = set()
    state: dict[str, int] = {}
    stack: list[str] = []

    def visit(role: str) -> None:
        state[role] = 1
        stack.append(role)
        for parent in roles[role]["inherits"]:
            if state.get(parent) == 1:
                loop = stack[stack.index(parent):]
                start = loop.index(min(loop))
                cycles.add(tuple(loop[start:] + loop[:start]))
            elif state.get(parent) is None:
                visit(parent)
        stack.pop()
        state[role] = 2

    for role in roles:
        if role not in state:
            visit(role)
    return [list(c) for c in sorted(cycles)]


def closure(roles: dict, role: str) -> list[str]:
    seen, todo = set(), [role]
    while todo:
        current = todo.pop()
        if current in seen:
            continue
        seen.add(current)
        todo.extend(roles[current]["inherits"])
    return sorted(seen)


def analyse(model: dict, forbid_wildcard: bool) -> dict:
    findings: list[dict] = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    roles, permissions = model["roles"], model["permissions"]
    for cycle in find_cycles(roles):
        add("FAIL", "inheritance-cycle", " -> ".join(cycle + [cycle[0]]), "roles inherit from each other in a loop")

    patterns = {name: sorted({g for r in closure(roles, name) for g in roles[r]["grants"]}) for name in roles}
    effective = {name: sorted(p for p in permissions if any(matches(g, p) for g in patterns[name])) for name in roles}
    user_patterns = {u: sorted({g for r in rs for g in patterns[r]}) for u, rs in model["users"].items()}
    user_effective = {u: sorted({p for r in rs for p in effective[r]}) for u, rs in model["users"].items()}

    for name, body in roles.items():
        for grant in body["grants"]:
            if grant != "*" and not any(matches(grant, p) for p in permissions):
                add("FAIL", "undeclared-permission", f"role {name}", f"grant '{grant}' matches no declared permission (typo?)")
            if grant == "*":
                add("FAIL" if forbid_wildcard else "WARN", "wildcard-admin", f"role {name}",
                    "grants every permission, including ones added later; prefer explicit grants plus a break-glass procedure")

    explicit = {g for body in roles.values() for g in body["grants"] if g != "*"}
    for permission in permissions:
        if not any(matches(g, permission) for g in explicit):
            add("WARN", "unused-permission", permission, "declared but granted to no role (other than through '*')")

    for rule in model["sod"]:
        needed = set(rule["permissions"])
        holders = [("role", r, set(effective[r])) for r in roles]
        for user, rs in model["users"].items():
            if not any(needed <= set(effective[r]) for r in rs):  # already reported via the role
                holders.append(("user", user, set(user_effective[user])))
        for kind, who, held in holders:
            if needed <= held:
                exempt = who in rule["exempt"]
                via = "" if kind == "role" else f" through roles {', '.join(model['users'][who])}"
                add("WARN" if exempt else "FAIL", "sod-conflict", f"{kind} {who}",
                    f"holds all of {', '.join(rule['permissions'])} ({rule['name']}){via}"
                    + (" — exempt, document the compensating control" if exempt else ""))

    results = []
    tested_roles: set[str] = set()
    for case in model["cases"]:
        if case["role"] is not None:
            grants = patterns[case["role"]]
            tested_roles.add(case["role"])
        else:
            grants = user_patterns[case["user"]]
            tested_roles.update(model["users"][case["user"]])
        actual = "allow" if any(matches(g, case["permission"]) for g in grants) else "deny"
        ok = actual == case["expect"]
        results.append({"case": case["index"], "subject": case["subject"], "permission": case["permission"],
                        "expect": case["expect"], "actual": actual, "ok": ok})
        if not ok:
            note = f" ({case['note']})" if case["note"] else ""
            add("FAIL", "case-mismatch", f"cases[{case['index']}]",
                f"{case['subject']} {case['permission']}: expected {case['expect']}, got {actual}{note}")
    for name in roles:
        if name not in tested_roles:
            add("WARN", "untested-role", f"role {name}", "no case exercises this role")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["where"], f["message"]))
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "model": model["name"],
        "permissions": permissions,
        "effective_permissions": effective,
        "user_effective_permissions": user_effective,
        "cases": results,
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    passed = sum(1 for c in report["cases"] if c["ok"])
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {report['model']}: {passed}/{len(report['cases'])} cases as expected, {fails} fail, {warns} warn",
             f"effective permissions ({len(report['permissions'])} declared):"]
    for role, perms in report["effective_permissions"].items():
        shown = "ALL" if perms == report["permissions"] else (", ".join(perms) or "(none)")
        lines.append(f"  role {role}: {shown}")
    for user, perms in report["user_effective_permissions"].items():
        shown = "ALL" if perms == report["permissions"] else (", ".join(perms) or "(none)")
        lines.append(f"  user {user}: {shown}")
    lines += [f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}" for f in report["findings"]]
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("model", type=Path, help="YAML or JSON role model with cases")
    parser.add_argument("--forbid-wildcard", action="store_true", help="make a role that grants '*' a FAIL")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        report = analyse(parse(load(args.model)), args.forbid_wildcard)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
