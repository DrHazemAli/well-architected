#!/usr/bin/env python3
"""Check a lifecycle manifest: stage order, artifacts, gates and cross-cutting evidence.

Usage:
    python3 scripts/lifecycle_check.py LIFECYCLE.yaml [--json]

Input: a YAML (or JSON) manifest:

    schema_version: 1
    system: shop
    inputs:
      - id: business-goal
        statement: "reduce checkout time"
    requirements:
      - id: req-latency
        statement: "p95 checkout under 300 ms"
        owner: product
    artifacts:
      - id: problem-statement
        kind: brief
        path: docs/problem.md
      - id: adr-architecture
        kind: adr
        path: docs/adr-001.md
      - id: perf-model
        kind: model
        path: docs/perf-model.md
      - id: consistency-model
        kind: model
        path: docs/consistency.md
    stages:
      - id: discover
        owner: product
        entry: [business-goal]
        exit: [problem-statement]
        gate:
          criteria: [problem agreed]
          evidence: [problem-statement]
        evidence:
          architecture: not-applicable
          performance: not-applicable
          consistency: not-applicable
        evidence_notes:
          architecture: "no architecture exists yet"
          performance: "the success metric is defined later"
          consistency: "data classification is in the problem statement"
        traces_to: [req-latency]
      # ... define, architect, build, verify, release, operate, retire
    retirement:
      plan: retire-plan
      data_retention: data-retention
      owner: operations

Rules:
  * The eight stages are discover, define, architect, build, verify, release, operate and retire,
    in that order. Every stage has an owner, entry artifacts, exit artifacts, a gate and traces.
  * Every stage entry references an input or an artifact from an earlier stage. Exit artifacts are
    unique. Every requirement is traced from at least one stage.
  * Every artifact id is declared, its path exists, and its kind is allowed.
  * Architecture, performance and consistency evidence is required at architect, verify, release,
    operate and retire. At earlier stages `not-applicable` requires a written note.
  * The release gate names a plan and a test. The retire stage and the retirement block name a
    retirement plan, a data-retention artifact and an owner.
  * Every gate criterion is stated and every gate evidence artifact exists.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid manifest. `--json` prints
`schema_version`, `tool`, `ok`, `stages`, `artifacts`, `findings` and `warnings`.

Deterministic: standard library plus PyYAML; files and findings are sorted; no clock, randomness or
network. Artifact paths are checked for existence, never read or executed.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "lifecycle-check"
STAGES = ["discover", "define", "architect", "build", "verify", "release", "operate", "retire"]
KINDS = {"brief", "requirement", "adr", "design", "test", "metric", "model", "runbook",
         "migration", "plan", "record", "other"}
EVIDENCE_KEYS = ("architecture", "performance", "consistency")
ARCH_KINDS = {"adr", "design"}
PERF_KINDS = {"model", "test", "metric"}
CONS_KINDS = {"adr", "model", "test", "metric", "plan"}
STRICT_EVIDENCE = {"architect", "verify", "release", "operate", "retire"}
ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class ManifestError(Exception):
    pass


def as_list(value: object, where: str) -> list:
    if not isinstance(value, list):
        raise ManifestError(f"{where} must be a list")
    return value


def as_string(value: object, where: str) -> str:
    if not isinstance(value, str) or not value:
        raise ManifestError(f"{where} must be a non-empty string")
    return value


def load_manifest(path: Path) -> dict:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ManifestError(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise ManifestError(f"{path}: invalid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise ManifestError("manifest must be a mapping")
    allowed = {"schema_version", "system", "inputs", "requirements", "artifacts", "stages",
               "retirement"}
    extra = set(data) - allowed
    if extra:
        raise ManifestError(f"unknown keys: {sorted(extra)}")
    if data.get("schema_version") != 1:
        raise ManifestError("schema_version must be 1")
    system = as_string(data.get("system"), "system")
    inputs = []
    for index, item in enumerate(as_list(data.get("inputs"), "inputs")):
        where = f"inputs[{index}]"
        if not isinstance(item, dict) or set(item) != {"id", "statement"}:
            raise ManifestError(f"{where} must have exactly id and statement")
        as_string(item.get("id"), f"{where}.id")
        as_string(item.get("statement"), f"{where}.statement")
        inputs.append(item)
    if not inputs:
        raise ManifestError("inputs must be a non-empty list")
    requirements = []
    req_ids: set[str] = set()
    for index, item in enumerate(as_list(data.get("requirements"), "requirements")):
        where = f"requirements[{index}]"
        if not isinstance(item, dict) or set(item) != {"id", "statement", "owner"}:
            raise ManifestError(f"{where} must have exactly id, statement and owner")
        for key in ("id", "statement", "owner"):
            as_string(item.get(key), f"{where}.{key}")
        if not ID_RE.fullmatch(item["id"]) or item["id"] in req_ids:
            raise ManifestError(f"{where}.id must be unique kebab-case")
        req_ids.add(item["id"])
        requirements.append(item)
    if not requirements:
        raise ManifestError("requirements must be a non-empty list")
    artifacts = []
    artifact_ids: set[str] = set()
    for index, item in enumerate(as_list(data.get("artifacts"), "artifacts")):
        where = f"artifacts[{index}]"
        if not isinstance(item, dict) or set(item) != {"id", "kind", "path"}:
            raise ManifestError(f"{where} must have exactly id, kind and path")
        for key in ("id", "kind", "path"):
            as_string(item.get(key), f"{where}.{key}")
        if item["kind"] not in KINDS:
            raise ManifestError(f"{where}.kind must be one of {sorted(KINDS)}")
        if not ID_RE.fullmatch(item["id"]) or item["id"] in artifact_ids:
            raise ManifestError(f"{where}.id must be unique kebab-case")
        artifact_ids.add(item["id"])
        if not (path.parent / item["path"]).exists():
            raise ManifestError(f"{where}.path does not exist: {item['path']}")
        artifacts.append(item)
    if not artifacts:
        raise ManifestError("artifacts must be a non-empty list")
    stages_value = as_list(data.get("stages"), "stages")
    if len(stages_value) != len(STAGES):
        raise ManifestError(f"stages must contain exactly {len(STAGES)} stages in order")
    stages = []
    for index, item in enumerate(stages_value):
        where = f"stages[{index}]"
        if not isinstance(item, dict):
            raise ManifestError(f"{where} must be a mapping")
        extra = set(item) - {"id", "owner", "entry", "exit", "gate", "evidence",
                             "evidence_notes", "traces_to"}
        if extra:
            raise ManifestError(f"{where}: unknown keys {sorted(extra)}")
        if item.get("id") != STAGES[index]:
            raise ManifestError(f"{where}.id must be '{STAGES[index]}'")
        as_string(item.get("owner"), f"{where}.owner")
        entry = as_list(item.get("entry"), f"{where}.entry")
        exit_list = as_list(item.get("exit"), f"{where}.exit")
        if not entry or not exit_list:
            raise ManifestError(f"{where}.entry and .exit must be non-empty")
        for key, values in (("entry", entry), ("exit", exit_list)):
            for value in values:
                if not isinstance(value, str) or not value:
                    raise ManifestError(f"{where}.{key} must contain non-empty strings")
        gate = item.get("gate")
        if not isinstance(gate, dict) or set(gate) != {"criteria", "evidence"}:
            raise ManifestError(f"{where}.gate must have exactly criteria and evidence")
        criteria = as_list(gate["criteria"], f"{where}.gate.criteria")
        evidence = as_list(gate["evidence"], f"{where}.gate.evidence")
        if not criteria or not evidence:
            raise ManifestError(f"{where}.gate.criteria and .evidence must be non-empty")
        if not all(isinstance(value, str) and value for value in criteria + evidence):
            raise ManifestError(f"{where}.gate values must be non-empty strings")
        evidence_map = item.get("evidence")
        if not isinstance(evidence_map, dict) or set(evidence_map) != set(EVIDENCE_KEYS):
            raise ManifestError(f"{where}.evidence must name architecture, performance and consistency")
        for key, value in evidence_map.items():
            if not isinstance(value, str) or not value:
                raise ManifestError(f"{where}.evidence.{key} must be an artifact id or not-applicable")
        notes = item.get("evidence_notes", {})
        if not isinstance(notes, dict) or not all(
                key in EVIDENCE_KEYS and isinstance(value, str) and value
                for key, value in notes.items()):
            raise ManifestError(f"{where}.evidence_notes must map evidence keys to notes")
        traces = as_list(item.get("traces_to", []), f"{where}.traces_to")
        if not all(isinstance(value, str) and value for value in traces):
            raise ManifestError(f"{where}.traces_to must contain non-empty strings")
        stages.append({"id": item["id"], "owner": item["owner"], "entry": entry,
                       "exit": exit_list, "criteria": criteria, "gate_evidence": evidence,
                       "evidence": evidence_map, "notes": notes, "traces_to": traces})
    retirement = data.get("retirement")
    if not isinstance(retirement, dict) or set(retirement) != {"plan", "data_retention", "owner"}:
        raise ManifestError("retirement must have exactly plan, data_retention and owner")
    for key in ("plan", "data_retention", "owner"):
        as_string(retirement.get(key), f"retirement.{key}")
    return {"system": system, "inputs": inputs, "requirements": requirements,
            "artifacts": artifacts, "stages": stages, "retirement": retirement}


def check(path: Path) -> tuple[int, dict]:
    loaded = load_manifest(path)
    findings: list[dict] = []
    artifacts = {item["id"]: item for item in loaded["artifacts"]}
    inputs = {item["id"] for item in loaded["inputs"]}
    requirements = {item["id"] for item in loaded["requirements"]}
    prior_exits: set[str] = set()
    all_exits: set[str] = set()
    for index, stage in enumerate(loaded["stages"]):
        where = stage["id"]
        for artifact_id in stage["entry"]:
            if artifact_id not in inputs and artifact_id not in prior_exits:
                findings.append({"kind": "broken-trace", "stage": where,
                                 "message": f"entry '{artifact_id}' is not an input or an earlier exit"})
        for artifact_id in stage["exit"]:
            if artifact_id not in artifacts:
                findings.append({"kind": "unknown-artifact", "stage": where,
                                 "message": f"exit '{artifact_id}' is not declared"})
            if artifact_id in all_exits:
                findings.append({"kind": "duplicate-exit", "stage": where,
                                 "message": f"'{artifact_id}' exits more than one stage"})
            all_exits.add(artifact_id)
        for artifact_id in stage["gate_evidence"]:
            if artifact_id not in artifacts:
                findings.append({"kind": "unknown-artifact", "stage": where,
                                 "message": f"gate evidence '{artifact_id}' is not declared"})
        if not any(artifact_id in stage["exit"] for artifact_id in stage["gate_evidence"]):
            findings.append({"kind": "gate-no-exit", "stage": where,
                             "message": "the gate evidence does not include any stage exit"})
        if stage["id"] == "release":
            kinds = {artifacts[item]["kind"] for item in stage["gate_evidence"]
                     if item in artifacts}
            if "plan" not in kinds or "test" not in kinds:
                findings.append({"kind": "release-gate", "stage": where,
                                 "message": "the release gate needs a plan and a test"})
        for key in EVIDENCE_KEYS:
            value = stage["evidence"][key]
            if value == "not-applicable":
                if not stage["notes"].get(key):
                    findings.append({"kind": "missing-evidence-note", "stage": where,
                                     "message": f"not-applicable {key} needs a note"})
                if stage["id"] in STRICT_EVIDENCE:
                    findings.append({"kind": "missing-evidence", "stage": where,
                                     "message": f"{key} evidence is required at {stage['id']}"})
                continue
            if value not in artifacts:
                findings.append({"kind": "unknown-artifact", "stage": where,
                                 "message": f"{key} evidence '{value}' is not declared"})
                continue
            kind = artifacts[value]["kind"]
            allowed = {"architecture": ARCH_KINDS, "performance": PERF_KINDS,
                       "consistency": CONS_KINDS}[key]
            if kind not in allowed:
                findings.append({"kind": "wrong-evidence-kind", "stage": where,
                                 "message": f"{key} evidence '{value}' has kind '{kind}', "
                                            f"not one of {sorted(allowed)}"})
        for req in stage["traces_to"]:
            if req not in requirements:
                findings.append({"kind": "unknown-requirement", "stage": where,
                                 "message": f"traces_to '{req}' is not declared"})
        prior_exits |= set(stage["exit"])
    traced = {req for stage in loaded["stages"] for req in stage["traces_to"]}
    for req in sorted(requirements - traced):
        findings.append({"kind": "untraced-requirement", "stage": "requirements",
                         "message": f"requirement '{req}' is not traced from any stage"})
    retire = loaded["stages"][-1]
    retirement = loaded["retirement"]
    for key in ("plan", "data_retention"):
        artifact_id = retirement[key]
        if artifact_id not in artifacts:
            findings.append({"kind": "unknown-artifact", "stage": "retire",
                             "message": f"retirement.{key} '{artifact_id}' is not declared"})
        elif artifact_id not in retire["exit"]:
            findings.append({"kind": "retirement-incomplete", "stage": "retire",
                             "message": f"retirement.{key} '{artifact_id}' is not a retire exit"})
    findings.sort(key=lambda item: (item["stage"], item["kind"], item["message"]))
    payload = {"schema_version": 1, "tool": TOOL, "ok": not findings, "system": loaded["system"],
               "stages": len(loaded["stages"]), "artifacts": len(loaded["artifacts"]),
               "findings": findings, "warnings": []}
    return (0 if not findings else 1), payload


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a lifecycle manifest.")
    parser.add_argument("manifest", help="YAML or JSON lifecycle manifest")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        code, payload = check(Path(args.manifest))
    except ManifestError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
        return code
    status = "PASS" if payload["ok"] else "FAIL"
    print(f"{status}: {payload['stages']} stages, {payload['artifacts']} artifacts, "
          f"{len(payload['findings'])} fail, {len(payload['warnings'])} warn")
    for finding in payload["findings"]:
        print(f"[FAIL] {finding['kind']}: {finding['stage']} ({finding['message']})")
    for warning in payload["warnings"]:
        print(f"[WARN] {warning['kind']}: {warning['stage']} ({warning['message']})")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
