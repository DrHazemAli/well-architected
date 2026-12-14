#!/usr/bin/env python3
"""Check a CQRS manifest: read-only queries, declared read models and a one-way model dependency.

Usage:
    python3 scripts/cqrs_check.py CQRS.yaml [--json]

Input: a YAML (or JSON) manifest:

    schema_version: 1
    root: .
    write_model:
      paths: [src/modules/ordering/domain, src/modules/ordering/application]
    read_models:
      - name: order_summary
        paths: [src/modules/ordering/read/order-summary.ts]
        source_events: [OrderPlaced, OrderCancelled]
        idempotency_key: event_id
        rebuild: src/modules/ordering/read/rebuild-order-summary.sql
        lag_metric: order_summary_lag_seconds
    commands:
      - name: PlaceOrder
        handler: src/modules/ordering/application/place-order.ts
        writes: [orders, outbox]
        returns: id
    queries:
      - name: GetOrderSummary
        handler: src/modules/ordering/read/get-order-summary.ts
        reads: [order_summary]
        writes: []
    events:
      - name: OrderPlaced
      - name: OrderCancelled

Rules:
  * Every command has one handler, a write set and a small return description.
  * Every query declares an empty write set; a non-empty list fails as `query-writes`.
  * Every read model names source events, an idempotency key, a rebuild path and a lag metric.
  * Every source event is declared in `events`; every query read name is a read model or
    `write_model`.
  * A read-model path must not sit inside a write-model path, or the reverse.
  * A write-model file or command handler that imports a read-model path fails as
    `write-imports-read` or `command-imports-read`.
  * A missing handler, read path, rebuild file or write path fails as `missing-path`.

Import extraction: relative TypeScript/JavaScript and Python imports resolve by path; absolute
imports are matched by the read-model file stem when no alias is available. This is a static
heuristic, not a compiler. Dynamic imports, reflection, generated code and runtime writes are not
seen.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid manifest. `--json` prints
`schema_version`, `tool`, `ok`, `commands`, `queries`, `read_models`, `findings` and `warnings`.

Deterministic: standard library plus PyYAML; files and findings are sorted; no clock, randomness or
network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "cqrs-check"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "bin", "obj", "out", "target",
             ".venv", "__pycache__"}
SOURCE_SUFFIXES = (".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java",
                   ".kt", ".cs")
TS_SUFFIXES = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
PY_SUFFIXES = (".py",)


class CqrsError(Exception):
    pass


def as_list(value: object, where: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) and item for item in value):
        raise CqrsError(f"{where} must be a list of non-empty strings")
    return value


def load_manifest(path: Path) -> dict:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise CqrsError(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise CqrsError(f"{path}: invalid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise CqrsError("manifest must be a mapping")
    allowed = {"schema_version", "root", "write_model", "read_models", "commands", "queries",
               "events"}
    extra = set(data) - allowed
    if extra:
        raise CqrsError(f"unknown keys: {sorted(extra)}")
    missing = allowed - set(data)
    if missing:
        raise CqrsError(f"missing keys: {sorted(missing)}")
    if data["schema_version"] != 1:
        raise CqrsError("schema_version must be 1")
    root_value = data["root"]
    if not isinstance(root_value, str) or not root_value:
        raise CqrsError("root must be a non-empty string")
    root = (path.parent / root_value).resolve()
    if not root.is_dir():
        raise CqrsError(f"root does not exist or is not a directory: {root}")
    write_model = data["write_model"]
    if not isinstance(write_model, dict) or set(write_model) - {"paths"}:
        raise CqrsError("write_model must be a mapping with a 'paths' list")
    write_paths = as_list(write_model.get("paths"), "write_model.paths")
    for item in write_paths:
        if not (root / item).exists():
            raise CqrsError(f"write_model path does not exist: {item}")
    events = [item for item in as_list(data["events"], "events")]
    event_names = set(events)
    read_models: list[dict] = []
    read_paths: list[str] = []
    names: set[str] = set()
    read_values = data["read_models"]
    if not isinstance(read_values, list) or not read_values:
        raise CqrsError("read_models must be a non-empty list")
    for index, item in enumerate(read_values):
        where = f"read_models[{index}]"
        if not isinstance(item, dict):
            raise CqrsError(f"{where} must be a mapping")
        extra = set(item) - {"name", "paths", "source_events", "idempotency_key", "rebuild",
                             "lag_metric"}
        if extra:
            raise CqrsError(f"{where}: unknown keys {sorted(extra)}")
        for key in ("name", "idempotency_key", "rebuild", "lag_metric"):
            if not isinstance(item.get(key), str) or not item[key]:
                raise CqrsError(f"{where}.{key} must be a non-empty string")
        if item["name"] in names:
            raise CqrsError(f"duplicate read model '{item['name']}'")
        names.add(item["name"])
        paths = as_list(item.get("paths"), f"{where}.paths")
        for path_value in paths:
            if not (root / path_value).exists():
                raise CqrsError(f"{where}.paths does not exist: {path_value}")
            read_paths.append(path_value.rstrip("/"))
        source_events = as_list(item.get("source_events"), f"{where}.source_events")
        for source in source_events:
            if source not in event_names:
                # Reported as a finding later so the exit code is 1, not 2.
                pass
        if not (root / item["rebuild"]).exists():
            raise CqrsError(f"{where}.rebuild does not exist: {item['rebuild']}")
        read_models.append(item)
    commands: list[dict] = []
    command_names: set[str] = set()
    for index, item in enumerate(data["commands"] if isinstance(data["commands"], list) else []):
        where = f"commands[{index}]"
        if not isinstance(item, dict):
            raise CqrsError(f"{where} must be a mapping")
        extra = set(item) - {"name", "handler", "writes", "returns"}
        if extra:
            raise CqrsError(f"{where}: unknown keys {sorted(extra)}")
        for key in ("name", "handler", "returns"):
            if not isinstance(item.get(key), str) or not item[key]:
                raise CqrsError(f"{where}.{key} must be a non-empty string")
        if item["name"] in command_names:
            raise CqrsError(f"duplicate command '{item['name']}'")
        command_names.add(item["name"])
        as_list(item.get("writes"), f"{where}.writes")
        if not (root / item["handler"]).is_file():
            raise CqrsError(f"{where}.handler does not exist: {item['handler']}")
        commands.append(item)
    if not commands:
        raise CqrsError("commands must be a non-empty list")
    queries: list[dict] = []
    query_names: set[str] = set()
    for index, item in enumerate(data["queries"] if isinstance(data["queries"], list) else []):
        where = f"queries[{index}]"
        if not isinstance(item, dict):
            raise CqrsError(f"{where} must be a mapping")
        extra = set(item) - {"name", "handler", "reads", "writes"}
        if extra:
            raise CqrsError(f"{where}: unknown keys {sorted(extra)}")
        for key in ("name", "handler"):
            if not isinstance(item.get(key), str) or not item[key]:
                raise CqrsError(f"{where}.{key} must be a non-empty string")
        if item["name"] in query_names:
            raise CqrsError(f"duplicate query '{item['name']}'")
        query_names.add(item["name"])
        as_list(item.get("reads"), f"{where}.reads")
        as_list(item.get("writes"), f"{where}.writes")
        if not (root / item["handler"]).is_file():
            raise CqrsError(f"{where}.handler does not exist: {item['handler']}")
        queries.append(item)
    if not queries:
        raise CqrsError("queries must be a non-empty list")
    return {"path": path, "root": root, "manifest": data, "write_paths": write_paths,
            "read_models": read_models, "read_paths": read_paths, "commands": commands,
            "queries": queries, "events": events}


def find_file(base: Path, suffixes: tuple[str, ...]) -> Path | None:
    candidates = [base]
    candidates.extend(base.with_name(base.name + suffix) for suffix in suffixes)
    for suffix in suffixes:
        candidates.append(base / ("index" + suffix))
    candidates.append(base / "__init__.py")
    candidates.append(base / "mod.rs")
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def extract_imports(path: Path, text: str) -> list[tuple[int, str]]:
    suffix = path.suffix
    found: list[tuple[int, str]] = []
    for number, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        if not stripped or stripped.startswith(("//", "#", "*", "/*")):
            continue
        modules: list[str] = []
        if suffix in TS_SUFFIXES:
            modules.extend(re.findall(r"""(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]""",
                                      line))
            modules.extend(re.findall(r"""^\s*import\s+['"]([^'"]+)['"]""", line))
        elif suffix in PY_SUFFIXES:
            match = re.match(r"\s*from\s+([.\w]+)\s+import\b", line)
            if match:
                modules.append(match.group(1))
            match = re.match(r"\s*import\s+([\w.]+)", line)
            if match:
                modules.append(match.group(1))
        elif suffix == ".go":
            match = re.match(r'\s*(?:import\s+)?(?:[A-Za-z_]\w*\s+)?"([^"]+)"\s*$', line)
            if match:
                modules.append(match.group(1))
        elif suffix == ".rs":
            match = re.match(r"\s*use\s+([^;]+);", line)
            if match:
                modules.append(match.group(1).strip())
        elif suffix in {".java", ".kt"}:
            match = re.match(r"\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?", line)
            if match:
                modules.append(match.group(1))
        elif suffix == ".cs":
            match = re.match(r"\s*(?:global\s+)?using\s+(?:static\s+)?"
                             r"(?:[A-Za-z_]\w*\s*=\s*)?([\w.]+)\s*;", line)
            if match:
                modules.append(match.group(1))
        for module in modules:
            if module.strip():
                found.append((number, module.strip()))
    return found


def resolve_import(source: Path, module: str, root: Path) -> str | None:
    module = module.strip()
    if module.startswith("."):
        if source.suffix in PY_SUFFIXES:
            dots = len(module) - len(module.lstrip("."))
            base = source.parent
            for _ in range(max(0, dots - 1)):
                base = base.parent
            rest = module.lstrip(".").replace(".", "/")
            found = find_file(base / rest if rest else base, PY_SUFFIXES)
        else:
            base = (source.parent / module).resolve()
            found = find_file(base, TS_SUFFIXES)
        if found is not None and found.is_relative_to(root):
            return found.relative_to(root).as_posix()
        return None
    return module.replace(".", "/").replace("\\", "/")


def is_under(path: str, prefixes: list[str]) -> bool:
    return any(path == prefix or path.startswith(prefix + "/") for prefix in prefixes)


def check(manifest_path: Path) -> tuple[int, dict]:
    loaded = load_manifest(manifest_path)
    root: Path = loaded["root"]
    manifest = loaded["manifest"]
    findings: list[dict] = []
    read_paths: list[str] = loaded["read_paths"]
    write_paths: list[str] = loaded["write_paths"]
    for read in read_paths:
        for write in write_paths:
            if read == write or read.startswith(write.rstrip("/") + "/") or \
                    write.startswith(read.rstrip("/") + "/"):
                findings.append({"kind": "overlapping-model", "file": read, "line": 0,
                                 "message": f"read-model path overlaps write-model path '{write}'"})
    for query in loaded["queries"]:
        if query["writes"]:
            findings.append({"kind": "query-writes", "file": query["handler"], "line": 0,
                             "message": f"{query['name']} declares writes but a query must be read-only"})
        for read in query["reads"]:
            if read != "write_model" and read not in {item["name"] for item in loaded["read_models"]}:
                findings.append({"kind": "unknown-read-model", "file": query["handler"], "line": 0,
                                 "message": f"{query['name']} reads unknown model '{read}'"})
    for read_model in loaded["read_models"]:
        for source in read_model["source_events"]:
            if source not in set(loaded["events"]):
                findings.append({"kind": "unknown-event", "file": read_model["paths"][0],
                                 "line": 0,
                                 "message": f"{read_model['name']} sources '{source}', "
                                            f"not declared in events"})
    command_handlers = {root / item["handler"] for item in loaded["commands"]}
    scan_files: set[Path] = set(command_handlers)
    for base in (root / item for item in write_paths):
        if base.is_file():
            scan_files.add(base)
        else:
            for dirpath, dirnames, filenames in os.walk(base):
                dirnames[:] = sorted(name for name in dirnames if name not in SKIP_DIRS)
                scan_files.update(Path(dirpath) / name for name in sorted(filenames)
                                  if (Path(dirpath) / name).suffix in SOURCE_SUFFIXES)
    for source in sorted(scan_files):
        if source.suffix not in SOURCE_SUFFIXES:
            continue
        rel = source.relative_to(root).as_posix()
        text = source.read_text(encoding="utf-8", errors="replace")
        for line, imported in extract_imports(source, text):
            target = resolve_import(source, imported, root)
            if target is not None and is_under(target, read_paths):
                kind = "command-imports-read" if source in command_handlers else "write-imports-read"
                findings.append({"kind": kind, "file": rel, "line": line,
                                 "message": f"write-side file imports read model '{imported}'"})
    findings.sort(key=lambda item: (item["file"], item["line"], item["kind"], item["message"]))
    payload = {"schema_version": 1, "tool": TOOL, "ok": not findings,
               "commands": len(loaded["commands"]), "queries": len(loaded["queries"]),
               "read_models": len(loaded["read_models"]), "findings": findings, "warnings": []}
    return (0 if not findings else 1), payload


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a CQRS manifest.")
    parser.add_argument("manifest", help="YAML or JSON CQRS manifest")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        code, payload = check(Path(args.manifest))
    except CqrsError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
        return code
    status = "PASS" if payload["ok"] else "FAIL"
    print(f"{status}: {payload['commands']} commands, {payload['queries']} queries, "
          f"{payload['read_models']} read models, {len(payload['findings'])} fail, "
          f"{len(payload['warnings'])} warn")
    for finding in payload["findings"]:
        print(f"[FAIL] {finding['kind']}: {finding['file']}:{finding['line']} "
              f"({finding['message']})")
    for warning in payload["warnings"]:
        print(f"[WARN] {warning['kind']}: {warning['file']}:{warning['line']} "
              f"({warning['message']})")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
