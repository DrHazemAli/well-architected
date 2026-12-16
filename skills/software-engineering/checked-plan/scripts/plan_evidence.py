"""Proof and artifact validation for checked-plan contracts."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Callable

from plan_lib import HEX64_RE, PROOF_KINDS, fingerprint, is_record, nonempty, safe_rel, under_root

Finding = dict[str, str]
Add = Callable[[str, str, str], None]


def _read_bytes(path: Path) -> bytes:
    return path.read_bytes()


def _validate_artifact(
    proof: dict[str, Any],
    at: str,
    plan: dict[str, Any],
    root: Path,
    verifications: dict[str, dict[str, Any]],
    add: Add,
) -> None:
    artifact = proof.get("artifact")
    if not safe_rel(artifact):
        add("unsafe-path", f"{at}.artifact", "must be a safe relative path")
        return
    path = under_root(root, artifact)
    if not path.is_file():
        add("missing-proof-artifact", f"{at}.artifact", f"artifact does not exist: {artifact}")
        return
    digest = hashlib.sha256(_read_bytes(path)).hexdigest()
    recorded = proof.get("artifact_sha256")
    if not isinstance(recorded, str) or not HEX64_RE.fullmatch(recorded):
        add("invalid-field", f"{at}.artifact_sha256", "must be a 64-character sha256 hex digest")
    elif recorded != digest:
        add("artifact-tampered", f"{at}.artifact_sha256", "artifact bytes do not match artifact_sha256")
    expected = fingerprint(plan, root)
    recorded_fp = proof.get("fingerprint")
    if not isinstance(recorded_fp, str) or not HEX64_RE.fullmatch(recorded_fp):
        add("invalid-field", f"{at}.fingerprint", "must be a 64-character sha256 hex digest")
    elif recorded_fp != expected:
        add("stale-evidence", f"{at}.fingerprint", "plan/files/verification inputs changed since this proof was captured")
    kind = proof.get("kind")
    if kind in ("command", "test-report", "check-report"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            add("invalid-proof-artifact", f"{at}.artifact", "command proof artifact must be valid JSON")
            return
        if not is_record(data) or data.get("schema_version") != 1:
            add("invalid-proof-artifact", f"{at}.artifact", "proof artifact needs schema_version 1")
            return
        for field in ("plan_id", "proof_id", "fingerprint", "result", "exit_code"):
            if field not in data:
                add("invalid-proof-artifact", f"{at}.artifact", f"proof artifact is missing {field}")
        if data.get("plan_id") != plan.get("id") or data.get("proof_id") != proof.get("id"):
            add("invalid-proof-artifact", f"{at}.artifact", "proof artifact does not match plan_id/proof_id")
        if data.get("fingerprint") != expected:
            add("stale-evidence", f"{at}.artifact", "proof artifact fingerprint is stale")
        if data.get("result") != "pass":
            add("proof-failed", f"{at}.result", "proof artifact did not pass")
        linked = verifications.get(str(proof.get("id")))
        if linked is not None:
            if data.get("verification_id") != linked.get("id"):
                add("invalid-proof-artifact", f"{at}.artifact", "proof artifact verification_id does not match")
            expect = linked.get("expect")
            if is_record(expect) and data.get("exit_code") != expect.get("exit_code"):
                add("invalid-proof-artifact", f"{at}.artifact", "proof artifact exit_code does not match expect")


def validate_proofs(
    plan: dict[str, Any],
    root: Path,
    declared_proof_ids: set[str],
    add: Add,
) -> None:
    proofs = plan.get("proofs")
    if not isinstance(proofs, list) or not proofs:
        add("missing-field", "proofs", "must declare at least one proof")
        return
    status = plan.get("status")
    verifications: dict[str, dict[str, Any]] = {}
    raw_verifications = plan.get("verifications")
    if isinstance(raw_verifications, list):
        for item in raw_verifications:
            if is_record(item) and nonempty(item.get("proof")):
                verifications[str(item["proof"])] = item
    seen: set[str] = set()
    for index, proof in enumerate(proofs):
        at = f"proofs[{index}]"
        if not is_record(proof):
            add("invalid-field", at, "must be a mapping")
            continue
        proof_id = proof.get("id")
        if not nonempty(proof_id) or not isinstance(proof_id, str) or proof_id in seen:
            add("invalid-field", f"{at}.id", "must be a unique non-empty id")
            continue
        seen.add(proof_id)
        if proof.get("kind") not in PROOF_KINDS:
            add("invalid-field", f"{at}.kind", f"must be one of {', '.join(PROOF_KINDS)}")
        result = proof.get("result")
        if result not in ("pass", "fail", "pending"):
            add("invalid-field", f"{at}.result", "must be pass, fail or pending")
        if result == "fail":
            add("proof-failed", f"{at}.result", "proof result is fail")
        if result == "pending":
            if status in ("verifying", "closed"):
                add("unverified-proof", f"{at}.result", "proof must pass before verifying or closing")
            continue
        if not nonempty(proof.get("observed")):
            add("missing-field", f"{at}.observed", "must be a non-empty string")
        if proof.get("kind") in ("review", "approval") and not nonempty(proof.get("owner")):
            add("missing-field", f"{at}.owner", "review and approval proofs need an owner")
        _validate_artifact(proof, at, plan, root, verifications, add)
    missing = declared_proof_ids - seen
    for proof_id in sorted(missing):
        add("unknown-proof", "proofs", f"referenced proof is not declared: {proof_id}")
