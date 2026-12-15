"""The finding contract for deterministic checks.

A finding describes one rule violation. It is not a verdict, a score, or a
paragraph of advice: it names the rule that broke and the object where the
break was seen. Text checks point at ``file`` and ``line``; checks over
structured input (YAML, JSON, logs, prompts) point at ``where``, ``metric``,
``workload``, ``example``, ``path`` or an explicit ``locator``.

Contract v2 requires both ``rule`` and a locator. Checks opt in by declaring
``"contract": 2`` in ``checks.json``; the runner validates every emitted
finding when that declaration is present. This module is the single place that
defines how a locator is read, so the runner, the seeded-defect benchmark and
the CLI gate agree.
"""

from __future__ import annotations

from typing import Any

LIST_KEYS = ("findings", "gate_findings")
LOCATOR_KEYS = ("locator", "where", "metric", "workload", "example", "path")


def finding_rule(finding: Any) -> str | None:
    """Return the rule id, or None when the finding does not name one."""
    if not isinstance(finding, dict):
        return None
    rule = finding.get("rule")
    if not isinstance(rule, str) or not rule.strip():
        return None
    return rule.strip()


def finding_locator(finding: Any) -> str | None:
    """Return one canonical locator for a finding.

    Text locations render as ``file:line``. Structured locations keep the
    value of the first present locator field, for example
    ``POST /checkout`` or ``cache_requests_total``.
    """
    if not isinstance(finding, dict):
        return None
    file = finding.get("file")
    line = finding.get("line")
    if isinstance(file, str) and file.strip() and line not in (None, "", 0):
        return f"{file.strip()}:{line}"
    for key in LOCATOR_KEYS:
        value = finding.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def validate_finding(finding: Any, index: int | None = None) -> list[str]:
    """Return every contract problem in one finding."""
    label = f"finding[{index}]" if index is not None else "finding"
    if not isinstance(finding, dict):
        return [f"{label}: must be an object"]
    problems: list[str] = []
    if finding_rule(finding) is None:
        problems.append(f"{label}: missing a non-empty 'rule'")
    if finding_locator(finding) is None:
        problems.append(
            f"{label}: missing a locator (file+line, locator, path, where, "
            "metric, workload or example)"
        )
    return problems


def validate_payload(payload: Any) -> list[str]:
    """Return every contract problem in a check's JSON report."""
    if not isinstance(payload, dict):
        return ["report: must be a JSON object"]
    problems: list[str] = []
    for key in LIST_KEYS:
        value = payload.get(key)
        if value is None:
            continue
        if not isinstance(value, list):
            problems.append(f"{key}: must be a list of findings")
            continue
        for index, finding in enumerate(value):
            problems.extend(validate_finding(finding, index))
    return problems
