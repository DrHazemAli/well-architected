#!/usr/bin/env python3
"""Validate per-environment configuration files against a config schema, without printing secrets.

Usage:
    python3 scripts/config_check.py SCHEMA.yaml --env NAME=FILE [--env NAME=FILE ...] [--json]

Schema (YAML or JSON):

    secret_reference_prefixes: ["${", "vault:"]   # values that point to a secret store; default ["${"]
    keys:
      DATABASE_URL:
        type: url            # string | int | number | bool | url | enum | duration
        required: true       # must be present in every environment (unless a default exists)
        secret: true         # the value must not be written in a plain config file
      HTTP_PORT:
        type: int
        default: 8080
        min: 1               # optional bounds for int / number
        max: 65535
      LOG_LEVEL:
        type: enum
        values: [debug, info, warn, error]
        default: info
        varies: [development]   # which environments may differ from the others (see below)
      REQUEST_TIMEOUT:
        type: duration       # 250ms, 5s, 2m, 1h
        varies: false

Environment files: `.env` files (KEY=VALUE lines, `#` comments, optional `export ` prefix, optional
single or double quotes) or YAML/JSON mappings; nested mappings are flattened with "." between keys.
The tool reads files only. It never reads the process environment, so results do not depend on the
machine that runs it.

`varies` (default true) says which environments may hold a different effective value:
  true            any environment may differ
  false           every environment must have the same effective value
  [env, ...]      only the listed environments may differ; all others must agree with each other
                  (names of environments not passed with --env are ignored)
The effective value is the file value, or the schema default when the file omits the key.

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL missing-required   a required key without a default is absent (or empty) in an environment.
  FAIL type               a value does not parse as the declared type, is outside min/max, or is
                          not one of the enum values.
  FAIL secret-in-file     a key marked secret has a literal value in the file (anything that does
                          not start with one of secret_reference_prefixes). Reference values are not
                          type-checked: they are resolved at runtime.
  FAIL secret-pattern     any value matches a well-known credential shape: a PEM private key block,
                          an AWS access key id (AKIA/ASIA + 16 upper-case letters or digits), a GitHub
                          token prefix (ghp_, gho_, ghu_, ghs_, ghr_, github_pat_), a URL with a password
                          (scheme://user:password@host), or a JSON Web Token (three base64url parts,
                          the first two starting with eyJ). Heuristic, not exhaustive.
  FAIL unknown-key        a key appears in an environment file but not in the schema (drift).
  FAIL not-allowed-diff   effective values differ between environments that `varies` does not allow
                          to differ.
  WARN secret-name        a key (in the schema or not) not marked secret whose name contains PASSWORD, PASSWD, SECRET, TOKEN,
                          API_KEY, APIKEY, PRIVATE_KEY or CREDENTIAL has a literal value.
  WARN unused-key         a schema key is set in no environment and has no default.

Values of secret keys, and any value that matched a credential pattern, are never printed: they
appear as <masked>. Other values are printed only in not-allowed-diff findings.

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input (bad schema, unreadable or malformed file).
Standard library plus PyYAML for YAML input. Deterministic: findings are sorted.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

TOOL = "config-check"
TYPES = {"string", "int", "number", "bool", "url", "enum", "duration"}
SCHEMA_KEYS = {"type", "required", "default", "secret", "varies", "values", "min", "max", "description"}
KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.\-]*$")
DURATION_RE = re.compile(r"^\d+(ms|s|m|h)$")
SECRET_NAME_RE = re.compile(r"PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_KEY|CREDENTIAL", re.IGNORECASE)
PATTERNS = [
    ("PEM private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("AWS access key id", re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b")),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})")),
    ("URL with password", re.compile(r"[a-z][a-z0-9+.\-]*://[^/\s:@]+:[^/\s@]+@", re.IGNORECASE)),
    ("JSON Web Token", re.compile(r"\beyJ[A-Za-z0-9_\-]+\.eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+")),
]
MASK = "<masked>"


class InputProblem(Exception):
    pass


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc


def load_structured(path: Path):
    text = read(path)
    if path.suffix.lower() == ".json":
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    try:
        import yaml  # PyYAML, only needed for YAML input
    except ImportError as exc:
        raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
    try:
        return yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path} is not valid YAML: {exc}") from exc


def flatten(data: dict, prefix: str = "") -> dict:
    out = {}
    for key, value in data.items():
        name = f"{prefix}{key}"
        if isinstance(value, dict):
            out.update(flatten(value, name + "."))
        else:
            out[name] = value
    return out


def load_dotenv(path: Path) -> dict:
    values = {}
    for number, raw in enumerate(read(path).splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].lstrip()
        key, sep, value = line.partition("=")
        key = key.strip()
        if not sep or not KEY_RE.match(key):
            raise InputProblem(f"{path}:{number}: expected KEY=VALUE")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()
        if key in values:
            raise InputProblem(f"{path}:{number}: {key} is set twice")
        values[key] = value
    return values


def load_env(path: Path) -> dict:
    if path.suffix.lower() in (".yaml", ".yml", ".json"):
        data = load_structured(path)
        if data is None:
            return {}
        if not isinstance(data, dict):
            raise InputProblem(f"{path} must contain a mapping of keys to values")
        return flatten(data)
    return load_dotenv(path)


def parse_schema(data) -> tuple[dict, list[str]]:
    if not isinstance(data, dict) or not isinstance(data.get("keys"), dict) or not data["keys"]:
        raise InputProblem("the schema must contain a non-empty 'keys' mapping")
    prefixes = data.get("secret_reference_prefixes", ["${"])
    if not isinstance(prefixes, list) or not all(isinstance(p, str) and p for p in prefixes):
        raise InputProblem("secret_reference_prefixes must be a list of non-empty strings")
    keys = {}
    for name, spec in data["keys"].items():
        label = f"schema key {name}"
        if not isinstance(name, str) or not KEY_RE.match(name):
            raise InputProblem(f"{label}: invalid key name")
        if not isinstance(spec, dict):
            raise InputProblem(f"{label}: must be a mapping")
        extra = set(spec) - SCHEMA_KEYS
        if extra:
            raise InputProblem(f"{label}: unknown fields {sorted(extra)}")
        kind = spec.get("type", "string")
        if kind not in TYPES:
            raise InputProblem(f"{label}: type must be one of {', '.join(sorted(TYPES))}")
        if kind == "enum" and (not isinstance(spec.get("values"), list) or not spec["values"]):
            raise InputProblem(f"{label}: enum needs a non-empty 'values' list")
        for flag in ("required", "secret"):
            if not isinstance(spec.get(flag, False), bool):
                raise InputProblem(f"{label}: {flag} must be true or false")
        varies = spec.get("varies", True)
        if not (isinstance(varies, bool) or (isinstance(varies, list) and all(isinstance(v, str) for v in varies))):
            raise InputProblem(f"{label}: varies must be true, false or a list of environment names")
        entry = {"type": kind, "required": spec.get("required", False), "secret": spec.get("secret", False),
                 "varies": varies, "values": [str(v) for v in spec.get("values", [])],
                 "min": spec.get("min"), "max": spec.get("max"), "has_default": "default" in spec}
        if entry["has_default"]:
            problem = type_problem(spec["default"], entry)
            if problem:
                raise InputProblem(f"{label}: default {problem}")
            if entry["secret"]:
                raise InputProblem(f"{label}: a secret key must not have a default value in the schema")
            entry["default"] = normalise(spec["default"], entry)
        keys[name] = entry
    return keys, prefixes


def as_text(value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def type_problem(value, spec: dict) -> str | None:
    kind = spec["type"]
    text = as_text(value).strip()
    if kind == "string":
        return None
    if kind == "int":
        if isinstance(value, bool) or not re.fullmatch(r"[+-]?\d+", text):
            return f"is not an integer"
        number = int(text)
    elif kind == "number":
        try:
            number = float(text)
        except ValueError:
            return "is not a number"
        if isinstance(value, bool) or number != number:
            return "is not a number"
    elif kind == "bool":
        if text.lower() not in ("true", "false", "1", "0"):
            return "is not a boolean (true/false/1/0)"
        return None
    elif kind == "url":
        parts = urlsplit(text)
        if not parts.scheme or not parts.netloc:
            return "is not an absolute URL"
        return None
    elif kind == "enum":
        return None if text in spec["values"] else f"is not one of {', '.join(spec['values'])}"
    else:  # duration
        return None if DURATION_RE.match(text) else "is not a duration like 250ms, 5s, 2m, 1h"
    if spec["min"] is not None and number < spec["min"]:
        return f"is below the minimum {spec['min']}"
    if spec["max"] is not None and number > spec["max"]:
        return f"is above the maximum {spec['max']}"
    return None


def normalise(value, spec: dict) -> str:
    text = as_text(value).strip()
    if spec["type"] == "bool":
        return "true" if text.lower() in ("true", "1") else "false"
    if spec["type"] == "int":
        return str(int(text))
    if spec["type"] == "number":
        return repr(float(text))
    return text


def credential_shape(text: str) -> str | None:
    for label, pattern in PATTERNS:
        if pattern.search(text):
            return label
    return None


def analyse(keys: dict, prefixes: list[str], envs: dict[str, dict]) -> dict:
    findings = []

    def add(severity: str, rule: str, env: str, key: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "env": env, "key": key, "message": message})

    effective: dict[str, dict[str, str]] = {name: {} for name in keys}
    sensitive: set[tuple[str, str]] = set()
    for env, values in envs.items():
        for key, raw in values.items():
            text = "" if raw is None else as_text(raw)
            shape = credential_shape(text)
            if shape:
                sensitive.add((env, key))
                add("FAIL", "secret-pattern", env, key, f"value has the shape of a credential: {shape} ({MASK}); move it to a secret store")
            spec = keys.get(key)
            reference = any(text.startswith(p) for p in prefixes)
            if spec is None:
                add("FAIL", "unknown-key", env, key, "not in the schema; add it to the schema or remove it (drift)")
            if text.strip() == "":
                continue
            if spec is not None and spec["secret"]:
                if not reference:
                    add("FAIL", "secret-in-file", env, key, f"secret key has a literal value ({MASK}); store a reference "
                        f"({', '.join(prefixes)}) and inject the value at runtime")
            elif not shape and not reference and SECRET_NAME_RE.search(key):
                sensitive.add((env, key))
                add("WARN", "secret-name", env, key, f"name suggests a credential but is not marked secret in the "
                    f"schema ({MASK}); declare it with secret: true or rename it")
            if spec is None:
                continue
            if reference:
                effective[key][env] = text  # a reference is resolved at runtime; its type is checked there
                continue
            problem = type_problem(text, spec)
            if problem:
                shown = MASK if spec["secret"] or (env, key) in sensitive else repr(text)
                add("FAIL", "type", env, key, f"value {shown} {problem} (type {spec['type']})")
                continue
            effective[key][env] = normalise(text, spec)
        for key, spec in keys.items():
            present = key in values and as_text(values[key]).strip() != ""
            if spec["required"] and not present and not spec["has_default"]:
                add("FAIL", "missing-required", env, key, "required key is missing or empty")
            if not present and spec["has_default"]:
                effective[key][env] = spec["default"]

    for key, spec in keys.items():
        if not spec["has_default"] and not any(key in values for values in envs.values()):
            add("WARN", "unused-key", "*", key, "set in no environment and has no default")
        varies = spec["varies"]
        if varies is True:
            continue
        allowed = set() if varies is False else set(varies)
        checked = {env: v for env, v in effective[key].items() if env not in allowed}
        if len(set(checked.values())) > 1:
            if spec["secret"] or any((env, key) in sensitive for env in checked):
                detail = ", ".join(sorted(checked))
                add("FAIL", "not-allowed-diff", "*", key, f"differs across {detail} ({MASK})")
            else:
                detail = ", ".join(f"{env}={checked[env]!r}" for env in sorted(checked))
                scope = "must be equal in every environment" if varies is False else \
                    f"may differ only in {', '.join(sorted(allowed))}"
                add("FAIL", "not-allowed-diff", "*", key, f"{scope}, but {detail}")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["env"], f["key"]))
    return {"schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
            "environments": sorted(envs), "schema_keys": len(keys), "findings": findings}


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {len(report['environments'])} environments, "
             f"{report['schema_keys']} schema keys: {fails} fail, {warns} warn",
             "environments: " + ", ".join(report["environments"])]
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['env']}: {f['key']}: {f['message']}")
    return "\n".join(lines)


def parse_env_args(items: list[str]) -> dict[str, dict]:
    envs = {}
    for item in items:
        name, sep, file = item.partition("=")
        if not sep or not name or not file:
            raise InputProblem(f"--env expects NAME=FILE, got '{item}'")
        if name in envs:
            raise InputProblem(f"environment '{name}' given twice")
        envs[name] = load_env(Path(file))
    return envs


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("schema", type=Path, help="YAML or JSON config schema")
    parser.add_argument("--env", action="append", default=[], metavar="NAME=FILE",
                        help="an environment and its .env / YAML / JSON file (repeatable)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if not args.env:
            raise InputProblem("give at least one --env NAME=FILE")
        keys, prefixes = parse_schema(load_structured(args.schema))
        envs = parse_env_args(args.env)
        report = analyse(keys, prefixes, envs)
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
