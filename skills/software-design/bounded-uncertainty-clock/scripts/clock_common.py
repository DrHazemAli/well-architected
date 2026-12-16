"""Shared deterministic helpers for bounded-uncertainty clock checks."""
from __future__ import annotations

import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

STATES = {"synchronized", "free_running", "unsynchronized", "unknown", "disrupted"}
TRUSTED_STATES = {"synchronized", "free_running"}
UNTRUSTED_STATES = {"unsynchronized", "unknown", "disrupted"}


class InputProblem(Exception):
    """Invalid manifest or trace structure (exit 2)."""


def as_mapping(value: Any, where: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise InputProblem(f"{where} must be a mapping")
    return value


def as_string(value: Any, where: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InputProblem(f"{where} must be a non-empty string")
    return value


def as_bool(value: Any, where: str) -> bool:
    if not isinstance(value, bool):
        raise InputProblem(f"{where} must be true or false")
    return value


def as_number(
    value: Any,
    where: str,
    *,
    minimum: str | None = None,
    positive: bool = False,
    allow_negative: bool = False,
) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputProblem(f"{where} must be a number")
    try:
        number = Decimal(str(value))
    except InvalidOperation as exc:
        raise InputProblem(f"{where} must be a finite number") from exc
    if not number.is_finite():
        raise InputProblem(f"{where} must be a finite number")
    if positive and number <= 0:
        raise InputProblem(f"{where} must be greater than 0")
    if not allow_negative and number < 0:
        raise InputProblem(f"{where} must be non-negative")
    if minimum is not None and number < Decimal(minimum):
        raise InputProblem(f"{where} must be at least {minimum}")
    return number


def allowed_keys(value: dict[str, Any], allowed: set[str], where: str) -> None:
    extra = set(value) - allowed
    if extra:
        raise InputProblem(f"{where}: unknown keys {sorted(extra)}")


def load_manifest(path: Path) -> Any:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path}: invalid YAML: {exc}") from exc
    return data


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc
    records: list[dict[str, Any]] = []
    for number, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path}:{number}: invalid JSON: {exc.msg}") from exc
        if not isinstance(item, dict):
            raise InputProblem(f"{path}:{number}: each line must be a JSON object")
        records.append(item)
    if not records:
        raise InputProblem(f"{path}: trace has no events")
    return records


def fmt_num(value: Decimal) -> str:
    text = format(value.normalize(), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def print_report(
    tool: str,
    summary: str,
    findings: list[dict[str, str]],
    warnings: list[dict[str, str]],
    extra: dict[str, Any],
    as_json: bool,
) -> int:
    findings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    warnings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    ok = not findings
    if as_json:
        print(json.dumps({
            "schema_version": 1,
            "tool": tool,
            "ok": ok,
            **extra,
            "findings": findings,
            "warnings": warnings,
        }, indent=2, sort_keys=True))
    else:
        status = "PASS" if ok else "FAIL"
        print(f"{status}: {summary}")
        for finding in [*findings, *warnings]:
            print(f"[{finding['severity']}] {finding['rule']}: {finding['locator']}: {finding['message']}")
    return 0 if ok else 1
