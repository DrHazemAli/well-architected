"""Structural validation for checked-plan contracts."""
from __future__ import annotations

import fnmatch
from pathlib import Path
from typing import Any, Callable

from plan_lib import (
    CHANGES, CONSTRAINT_KINDS, DECISION_STATUSES, ID_RE, MODES, STAGES, STATUSES,
    VERIFICATION_KINDS, is_record, nonempty, safe_rel, string_list, under_root, unique_ids,
)

Finding = dict[str, str]
Add = Callable[[str, str, str], None]


def validate_identity(plan: dict[str, Any], add: Add) -> None:
    if plan.get("schema_version") != 1:
        add("invalid-field", "schema_version", "must be 1")
    if not isinstance(plan.get("id"), str) or not ID_RE.fullmatch(plan["id"]):
        add("invalid-field", "id", "must be kebab-case")
    if plan.get("status") not in STATUSES:
        add("invalid-field", "status", f"must be one of {', '.join(STATUSES)}")
    if not nonempty(plan.get("objective")):
        add("missing-field", "objective", "must be a non-empty string")
    string_list(plan.get("definition_of_done"), "definition_of_done", add)
    string_list(plan.get("out_of_scope"), "out_of_scope", add, allow_empty=True)


def validate_constraints_and_requirements(plan: dict[str, Any], root: Path, proof_ids: set[str], add: Add) -> tuple[set[str], set[str]]:
    requirements = plan.get("requirements")
    if not isinstance(requirements, list) or not requirements:
        add("missing-field", "requirements", "must list at least one requirement")
        requirements = []
    req_ids = set(unique_ids(requirements, "requirements", add))
    for index, item in enumerate(requirements):
        at = f"requirements[{index}]"
        if not is_record(item):
            add("invalid-field", at, "must be a mapping")
            continue
        for key in ("statement", "source", "owner"):
            if not nonempty(item.get(key)):
                add("missing-field", f"{at}.{key}", "must be a non-empty string")
    constraints = plan.get("hard_constraints")
    if not isinstance(constraints, list) or not constraints:
        add("missing-field", "hard_constraints", "must list at least one hard constraint")
        constraints = []
    constraint_ids = set(unique_ids(constraints, "hard_constraints", add))
    for index, item in enumerate(constraints):
        at = f"hard_constraints[{index}]"
        if not is_record(item):
            add("invalid-field", at, "must be a mapping")
            continue
        for key in ("statement", "source", "owner", "enforcement"):
            if not nonempty(item.get(key)):
                add("missing-field", f"{at}.{key}", "must be a non-empty string")
        if item.get("kind") not in CONSTRAINT_KINDS:
            add("invalid-field", f"{at}.kind", f"must be one of {', '.join(CONSTRAINT_KINDS)}")
        proofs = string_list(item.get("proofs"), f"{at}.proofs", add)
        for proof_id in proofs:
            if proof_id not in proof_ids:
                add("unknown-proof", f"{at}.proofs", f"unknown proof id: {proof_id}")
    return req_ids, constraint_ids


def validate_verifications(plan: dict[str, Any], req_ids: set[str], constraint_ids: set[str], proof_ids: set[str], add: Add) -> list[dict[str, Any]]:
    verifications = plan.get("verifications")
    if not isinstance(verifications, list) or not verifications:
        add("missing-field", "verifications", "must list at least one verification")
        return []
    unique_ids(verifications, "verifications", add)
    covered: set[str] = set()
    valid: list[dict[str, Any]] = []
    for index, item in enumerate(verifications):
        at = f"verifications[{index}]"
        if not is_record(item):
            add("invalid-field", at, "must be a mapping")
            continue
        for key in ("owner",):
            if not nonempty(item.get(key)):
                add("missing-field", f"{at}.{key}", "must be a non-empty string")
        if item.get("mode") not in MODES:
            add("invalid-field", f"{at}.mode", f"must be one of {', '.join(MODES)}")
        if item.get("kind") not in VERIFICATION_KINDS:
            add("invalid-field", f"{at}.kind", f"must be one of {', '.join(VERIFICATION_KINDS)}")
        if item.get("stage") not in STAGES:
            add("invalid-field", f"{at}.stage", f"must be one of {', '.join(STAGES)}")
        targets = string_list(item.get("targets"), f"{at}.targets", add)
        for target in targets:
            if target.startswith("gate:"):
                if target[5:] not in STAGES:
                    add("invalid-field", f"{at}.targets", f"unknown gate target: {target}")
            elif target not in req_ids and target not in constraint_ids:
                add("unknown-target", f"{at}.targets", f"unknown target: {target}")
            else:
                covered.add(target)
        method = item.get("method")
        if method not in ("command", "review"):
            add("invalid-field", f"{at}.method", "must be command or review")
        elif method == "command":
            command = string_list(item.get("command"), f"{at}.command", add)
            if command and any("\x00" in part for part in command):
                add("invalid-field", f"{at}.command", "must not contain NUL")
            expect = item.get("expect")
            if not is_record(expect) or not isinstance(expect.get("exit_code"), int) or not 0 <= expect["exit_code"] <= 255:
                add("invalid-field", f"{at}.expect.exit_code", "must be an integer 0..255")
            elif expect.get("stdout_contains") is not None:
                string_list(expect["stdout_contains"], f"{at}.expect.stdout_contains", add, allow_empty=True)
        proof_id = item.get("proof")
        if not nonempty(proof_id) or proof_id not in proof_ids:
            add("unknown-proof", f"{at}.proof", "must reference a declared proof id")
        valid.append(item)
    for missing in sorted((req_ids | constraint_ids) - covered):
        add("untraced-target", "verifications", f"no verification targets {missing}")
    return valid


def validate_files(plan: dict[str, Any], root: Path, changed_files: list[str], add: Add, plan_path: Path | None = None) -> None:
    files = plan.get("files")
    if not isinstance(files, list) or not files:
        add("missing-field", "files", "must declare at least one file change")
        return
    seen: set[str] = set()
    declared: list[str] = []
    for index, item in enumerate(files):
        at = f"files[{index}]"
        if not is_record(item):
            add("invalid-field", at, "must be a mapping")
            continue
        path = item.get("path")
        if not safe_rel(path):
            add("unsafe-path", f"{at}.path", "must be a safe relative path")
            continue
        normalized = path.replace("\\", "/").strip("./")
        if normalized in seen:
            add("duplicate-path", f"{at}.path", f"duplicate path: {path}")
        seen.add(normalized)
        declared.append(normalized)
        if item.get("change") not in CHANGES:
            add("invalid-field", f"{at}.change", f"must be one of {', '.join(CHANGES)}")
        if not nonempty(item.get("reason")):
            add("missing-field", f"{at}.reason", "must be a non-empty string")
        status = plan.get("status")
        if status in ("verifying", "closed") and item.get("change") in ("add", "replace", "keep"):
            if not under_root(root, path).is_file():
                add("missing-file", f"{at}.path", f"declared {item.get('change')} file does not exist: {path}")
        if status in ("verifying", "closed") and item.get("change") == "remove":
            if under_root(root, path).exists():
                add("unremoved-file", f"{at}.path", f"declared removed file still exists: {path}")
    ignored_plans = {(root / f".well-architected/plans/{plan.get('id')}.yaml").resolve()}
    if plan_path is not None:
        ignored_plans.add(plan_path.resolve())
    for raw in changed_files:
        path = raw.replace("\\", "/").strip("./")
        if path == "" or path.startswith(".well-architected/proofs/"):
            continue
        if (root / path).resolve() in ignored_plans:
            continue
        if not any(fnmatch.fnmatchcase(path, pattern) or path == pattern for pattern in declared):
            add("undeclared-change", "files", f"changed file is not declared in the plan: {path}")
