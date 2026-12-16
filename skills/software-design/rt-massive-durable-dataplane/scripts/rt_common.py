"""Shared deterministic helpers for the massive durable data-plane checks."""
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


class InputProblem(Exception):
    pass


def as_mapping(value: Any, where: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise InputProblem(f"{where} must be a mapping")
    return value


def allowed(value: dict[str, Any], keys: set[str], where: str) -> None:
    extra = set(value) - keys
    if extra:
        raise InputProblem(f"{where}: unknown keys {sorted(extra)}")


def as_string(value: Any, where: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InputProblem(f"{where} must be a non-empty string")
    return value


def as_bool(value: Any, where: str) -> bool:
    if not isinstance(value, bool):
        raise InputProblem(f"{where} must be true or false")
    return value


def as_int(value: Any, where: str, *, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise InputProblem(f"{where} must be an integer >= {minimum}")
    return value


def as_number(value: Any, where: str, *, minimum: str | None = None, positive: bool = False) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputProblem(f"{where} must be a number")
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise InputProblem(f"{where} must be a finite number") from exc
    if not result.is_finite():
        raise InputProblem(f"{where} must be a finite number")
    if positive and result <= 0:
        raise InputProblem(f"{where} must be greater than 0")
    if minimum is not None and result < Decimal(minimum):
        raise InputProblem(f"{where} must be at least {minimum}")
    if not positive and minimum is None and result < 0:
        raise InputProblem(f"{where} must be non-negative")
    return result


def load_yaml(path: Path) -> Any:
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise InputProblem(f"invalid YAML: {exc}") from exc


def fmt(value: Decimal) -> str:
    text = format(value.normalize(), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def report(tool: str, summary: str, findings: list[dict[str, str]], warnings: list[dict[str, str]],
           extra: dict[str, Any], as_json: bool) -> int:
    findings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    warnings.sort(key=lambda item: (item["locator"], item["rule"], item["message"]))
    ok = not findings
    if as_json:
        print(json.dumps({
            "schema_version": 1, "tool": tool, "ok": ok, **extra,
            "findings": findings, "warnings": warnings,
        }, indent=2, sort_keys=True))
    else:
        status = "PASS" if ok else "FAIL"
        print(f"{status}: {summary}")
        for finding in [*findings, *warnings]:
            print(f"[{finding['severity']}] {finding['rule']}: {finding['locator']}: {finding['message']}")
    return 0 if ok else 1
