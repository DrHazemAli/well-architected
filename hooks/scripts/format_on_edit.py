#!/usr/bin/env python3
"""PostToolUse hook for Write, Edit and MultiEdit: format the edited file.

Uses only formatters that are already installed; it never downloads anything. It always exits 0,
so a missing or failing formatter never blocks work. Turn it off with GUARDRAILS_FORMAT=0.

Formatters, by extension (first one found wins):
  .py              ruff format, black
  .js .jsx .ts .tsx .json .css .scss .md .yaml .yml .html
                   prettier from the project's node_modules/.bin only
  .go              gofmt -w
  .rs              rustfmt
  .cs              csharpier (dotnet tool), when on PATH
  .tf .tfvars      terraform fmt
  .bicep           bicep format
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


def project_prettier(start: Path) -> list[str] | None:
    for folder in [start, *start.parents]:
        candidate = folder / "node_modules" / ".bin" / ("prettier.cmd" if os.name == "nt" else "prettier")
        if candidate.exists():
            return [str(candidate), "--write"]
    return None


def formatter_for(path: Path) -> list[str] | None:
    ext = path.suffix.lower()
    if ext == ".py":
        if shutil.which("ruff"):
            return ["ruff", "format", "--quiet"]
        if shutil.which("black"):
            return ["black", "--quiet"]
    if ext in {".js", ".jsx", ".ts", ".tsx", ".json", ".css", ".scss", ".md", ".yaml", ".yml", ".html"}:
        return project_prettier(path.parent)
    if ext == ".go" and shutil.which("gofmt"):
        return ["gofmt", "-w"]
    if ext == ".rs" and shutil.which("rustfmt"):
        return ["rustfmt"]
    if ext == ".cs" and shutil.which("csharpier"):
        return ["csharpier", "format"]
    if ext in {".tf", ".tfvars"} and shutil.which("terraform"):
        return ["terraform", "fmt"]
    if ext == ".bicep" and shutil.which("bicep"):
        return ["bicep", "format"]
    return None


def main() -> int:
    if os.environ.get("GUARDRAILS_FORMAT") == "0":
        return 0
    try:
        event = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    raw = (event.get("tool_input") or {}).get("file_path")
    if not raw:
        return 0
    path = Path(raw)
    if not path.is_absolute():
        path = Path(event.get("cwd") or ".") / path
    if not path.is_file():
        return 0
    command = formatter_for(path)
    if command:
        try:
            subprocess.run([*command, str(path)], capture_output=True, timeout=50, check=False)
        except (OSError, subprocess.TimeoutExpired):
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
