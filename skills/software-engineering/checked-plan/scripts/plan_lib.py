"""Shared deterministic helpers for the checked-plan contract check."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any, Callable

STATUSES = ("planned", "implementing", "verifying", "closed")
CHANGES = ("add", "replace", "remove", "keep")
MODES = ("verification", "validation")
VERIFICATION_KINDS = (
    "static-check", "unit", "integration", "contract", "architecture",
    "performance", "consistency", "security", "manual",
)
STAGES = ("discover", "define", "architect", "build", "verify", "release", "operate", "retire")
STRICT_STAGES = {"architect", "verify", "release", "operate", "retire"}
EVIDENCE_KEYS = ("architecture", "performance", "consistency")
PROOF_KINDS = ("command", "test-report", "check-report", "metric", "artifact", "review", "approval")
CONSTRAINT_KINDS = (
    "architecture", "data-ownership", "security", "compliance", "performance",
    "consistency", "operability", "compatibility", "scope",
)
DECISION_STATUSES = ("accepted", "proposed", "rejected", "deprecated", "superseded")
ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PLACEHOLDER_RE = re.compile(r"\b(?:TBD|TODO|FIXME|REPLACE_ME|PLACEHOLDER)\b|<[^>\n]+>")


class PlanInputError(Exception):
    """Unreadable plan input (not a contract finding)."""


def is_record(value: Any) -> bool:
    return isinstance(value, dict)


def nonempty(value: Any) -> bool:
    return isinstance(value, str) and value.strip() != ""


def safe_rel(path: Any) -> bool:
    if not isinstance(path, str) or path.strip() == "" or "\x00" in path:
        return False
    if path.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", path):
        return False
    parts = re.split(r"[\\/]", path)
    return all(part not in ("", ".", "..") for part in parts)


def under_root(root: Path, relative: str) -> Path:
    if not safe_rel(relative):
        raise PlanInputError(f"unsafe relative path: {relative}")
    candidate = (root / relative).resolve()
    base = root.resolve()
    if candidate != base and base not in candidate.parents:
        raise PlanInputError(f"path escapes root: {relative}")
    return candidate


def load_yaml(path: Path) -> Any:
    try:
        import yaml
    except ImportError as exc:  # pragma: no cover
        raise PlanInputError("PyYAML is required: pip install pyyaml") from exc
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise PlanInputError(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise PlanInputError(f"{path}: invalid YAML: {exc}") from exc


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def fingerprint(plan: dict[str, Any], root: Path | None = None) -> str:
    canonical: dict[str, Any] = {
        key: value for key, value in plan.items() if key not in ("proofs", "status")
    }
    if root is not None and isinstance(plan.get("files"), list):
        entries: list[list[str]] = []
        for item in plan["files"]:
            if not is_record(item) or not safe_rel(item.get("path")):
                continue
            path = item["path"].replace("\\", "/").strip("./")
            target = under_root(root, item["path"])
            if target.is_file():
                digest = hashlib.sha256(target.read_bytes()).hexdigest()
            elif target.exists():
                digest = "directory"
            else:
                digest = "missing"
            entries.append([path, str(item.get("change", "")), digest])
        canonical["_file_inputs"] = sorted(entries)
    text = json.dumps(canonical, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return sha256_text(text)


def placeholders(value: Any, path: str = "") -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    if isinstance(value, str):
        match = PLACEHOLDER_RE.search(value)
        if match:
            found.append((path or "<root>", match.group(0)))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            found.extend(placeholders(item, f"{path}[{index}]"))
    elif isinstance(value, dict):
        for key, item in value.items():
            child = f"{path}.{key}" if path else str(key)
            found.extend(placeholders(item, child))
    return found


def string_list(value: Any, at: str, add: Callable[[str, str, str], None], *, allow_empty: bool = False) -> list[str]:
    if not isinstance(value, list) or (not allow_empty and not value):
        add("invalid-field", at, "must be a non-empty list of strings" if not allow_empty else "must be a list of strings")
        return []
    if not all(isinstance(item, str) and item.strip() != "" for item in value):
        add("invalid-field", at, "must contain only non-empty strings")
        return []
    return list(value)


def unique_ids(items: list[Any], at: str, add: Callable[[str, str, str], None]) -> list[str]:
    seen: set[str] = set()
    ids: list[str] = []
    for index, item in enumerate(items):
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or item["id"].strip() == "":
            add("invalid-field", f"{at}[{index}].id", "must be a non-empty id")
            continue
        item_id = str(item["id"])
        if not ID_RE.fullmatch(item_id) or item_id in seen:
            add("invalid-field", f"{at}[{index}].id", "must be unique kebab-case")
            continue
        seen.add(item_id)
        ids.append(item_id)
    return ids


def plan_label(plan_path: Path, root: Path) -> str:
    resolved = plan_path.resolve()
    try:
        return resolved.relative_to(root.resolve()).as_posix()
    except ValueError:
        return plan_path.name
