"""Architecture and lifecycle validation for checked-plan contracts."""
from __future__ import annotations

from pathlib import Path
from typing import Any, Callable

from plan_lib import (
    DATE_RE, DECISION_STATUSES, STAGES, STRICT_STAGES, is_record, nonempty, safe_rel,
    string_list, under_root, unique_ids,
)

Finding = dict[str, str]
Add = Callable[[str, str, str], None]


def validate_architecture(plan: dict[str, Any], root: Path, proof_ids: set[str], add: Add) -> None:
    arch = plan.get("architecture")
    if not is_record(arch):
        add("missing-field", "architecture", "must be a mapping")
        return
    if not nonempty(arch.get("style")):
        add("missing-field", "architecture.style", "must be a non-empty string")
    project = arch.get("project_config")
    if project is not None:
        if not safe_rel(project):
            add("unsafe-path", "architecture.project_config", "must be a safe relative path")
        else:
            path = under_root(root, project)
            if not path.is_file():
                add("missing-reference", "architecture.project_config", f"file does not exist: {project}")
            else:
                from plan_lib import load_yaml
                config = load_yaml(path)
                if is_record(config) and nonempty(config.get("architecture")) and config["architecture"] != arch.get("style"):
                    add("architecture-mismatch", "architecture.style",
                        f"plan uses {arch.get('style')} but project.yaml declares {config['architecture']}")
    manifests = arch.get("manifests", [])
    if not isinstance(manifests, list):
        add("invalid-field", "architecture.manifests", "must be a list")
        manifests = []
    for index, item in enumerate(manifests):
        at = f"architecture.manifests[{index}]"
        if not is_record(item) or not nonempty(item.get("kind")) or not safe_rel(item.get("path")):
            add("invalid-field", at, "must contain kind and a safe relative path")
            continue
        if not under_root(root, item["path"]).is_file():
            add("missing-reference", f"{at}.path", f"file does not exist: {item['path']}")
    decisions = arch.get("decisions")
    if not isinstance(decisions, list) or not decisions:
        add("missing-field", "architecture.decisions", "must list at least one architecture decision")
        decisions = []
    unique_ids(decisions, "architecture.decisions", add)
    for index, item in enumerate(decisions):
        at = f"architecture.decisions[{index}]"
        if not is_record(item):
            add("invalid-field", at, "must be a mapping")
            continue
        for key in ("rule", "reason", "revisit_when"):
            if not nonempty(item.get(key)):
                add("missing-field", f"{at}.{key}", "must be a non-empty string")
        if item.get("status") not in DECISION_STATUSES:
            add("invalid-field", f"{at}.status", f"must be one of {', '.join(DECISION_STATUSES)}")
        if plan.get("status") in ("verifying", "closed") and item.get("status") != "accepted":
            add("decision-not-accepted", f"{at}.status", "locked decisions must be accepted before verifying or closing")
        if not safe_rel(item.get("path")):
            add("unsafe-path", f"{at}.path", "must be a safe relative path")
        elif not under_root(root, item["path"]).is_file():
            add("missing-reference", f"{at}.path", f"file does not exist: {item['path']}")
    boundaries = arch.get("boundaries")
    if not isinstance(boundaries, list) or not boundaries:
        add("missing-field", "architecture.boundaries", "must declare at least one boundary")
        boundaries = []
    unique_ids(boundaries, "architecture.boundaries", add)
    for index, item in enumerate(boundaries):
        at = f"architecture.boundaries[{index}]"
        if not is_record(item):
            add("invalid-field", at, "must be a mapping")
            continue
        for key in ("object", "contract", "authority", "scope", "recovery"):
            if not nonempty(item.get(key)):
                add("missing-field", f"{at}.{key}", "must be a non-empty string")
        if not nonempty(item.get("evidence")) or item.get("evidence") not in proof_ids:
            add("unknown-proof", f"{at}.evidence", "must reference a declared proof id")
    exemptions = arch.get("exemptions", [])
    if not isinstance(exemptions, list):
        add("invalid-field", "architecture.exemptions", "must be a list")
        exemptions = []
    for index, item in enumerate(exemptions):
        at = f"architecture.exemptions[{index}]"
        if not is_record(item) or not all(nonempty(item.get(key)) for key in ("id", "owner", "reason", "scope")):
            add("invalid-field", at, "must contain id, owner, reason and scope")
            continue
        if not isinstance(item.get("expires"), str) or not DATE_RE.fullmatch(item["expires"]):
            add("invalid-field", f"{at}.expires", "must be YYYY-MM-DD")


def validate_lifecycle(plan: dict[str, Any], root: Path, proof_ids: set[str], add: Add) -> None:
    lifecycle = plan.get("lifecycle")
    if not is_record(lifecycle):
        add("missing-field", "lifecycle", "must be a mapping")
        return
    stage = lifecycle.get("stage")
    if stage not in STAGES:
        add("invalid-field", "lifecycle.stage", f"must be one of {', '.join(STAGES)}")
    manifest = lifecycle.get("manifest")
    if manifest is not None:
        if not safe_rel(manifest):
            add("unsafe-path", "lifecycle.manifest", "must be a safe relative path")
        elif not under_root(root, manifest).is_file():
            add("missing-reference", "lifecycle.manifest", f"file does not exist: {manifest}")
        else:
            from plan_lib import load_yaml
            data = load_yaml(under_root(root, manifest))
            if not is_record(data) or data.get("schema_version") != 1:
                add("invalid-reference", "lifecycle.manifest", "must be a schema_version 1 lifecycle manifest")
    gates = lifecycle.get("gates")
    if not isinstance(gates, list) or not gates:
        add("missing-field", "lifecycle.gates", "must declare at least one gate")
        gates = []
    stages_with_gate: set[str] = set()
    for index, gate in enumerate(gates):
        at = f"lifecycle.gates[{index}]"
        if not is_record(gate):
            add("invalid-field", at, "must be a mapping")
            continue
        if gate.get("stage") not in STAGES:
            add("invalid-field", f"{at}.stage", f"must be one of {', '.join(STAGES)}")
        else:
            stages_with_gate.add(gate["stage"])
        string_list(gate.get("criteria"), f"{at}.criteria", add)
        evidence = string_list(gate.get("evidence"), f"{at}.evidence", add)
        for evidence_id in evidence:
            if evidence_id not in proof_ids:
                add("unknown-proof", f"{at}.evidence", f"unknown proof id: {evidence_id}")
    if stage in STAGES and stage not in stages_with_gate:
        add("missing-gate", "lifecycle.gates", f"declares no gate for current stage {stage}")
    evidence_map = lifecycle.get("evidence")
    if not is_record(evidence_map):
        add("missing-field", "lifecycle.evidence", "must name architecture, performance and consistency")
    else:
        notes = lifecycle.get("notes", {})
        if not is_record(notes):
            notes = {}
        for key in ("architecture", "performance", "consistency"):
            value = evidence_map.get(key)
            if value == "not-applicable":
                if stage in STRICT_STAGES:
                    add("missing-evidence", f"lifecycle.evidence.{key}", f"{key} evidence is required at {stage}")
                elif not nonempty(notes.get(key)):
                    add("missing-evidence-note", f"lifecycle.notes.{key}", "not-applicable needs a note")
            elif not nonempty(value) or value not in proof_ids:
                add("unknown-proof", f"lifecycle.evidence.{key}", "must reference a declared proof id")
    retirement = lifecycle.get("retirement")
    if not is_record(retirement):
        add("missing-field", "lifecycle.retirement", "must declare plan, owner and reason")
    else:
        plan_ref = retirement.get("plan")
        if plan_ref == "not-applicable":
            if not nonempty(retirement.get("reason")):
                add("missing-field", "lifecycle.retirement.reason", "required when not-applicable")
            if not nonempty(retirement.get("owner")):
                add("missing-field", "lifecycle.retirement.owner", "required when not-applicable")
        elif not nonempty(plan_ref) or plan_ref not in proof_ids:
            add("unknown-proof", "lifecycle.retirement.plan", "must reference a declared proof id or not-applicable")
        files = plan.get("files", [])
        if isinstance(files, list) and any(is_record(f) and f.get("change") == "remove" for f in files) and plan_ref == "not-applicable":
            add("missing-retirement", "lifecycle.retirement.plan", "removing files needs a retirement proof, not not-applicable")
