# Hooks

Hooks are small scripts that Claude Code runs automatically before or after it uses a tool. The
hooks here install with the `guardrails` plugin (configured in [`guardrails.json`](../../hooks/guardrails.json)) and apply to every project you use it in, so
read them before you install, as you would any code that runs on your machine.

| Hook | Runs | What it does |
|---|---|---|
| [`secret_scan.py`](../../hooks/scripts/secret_scan.py) | Before `Write`, `Edit`, `MultiEdit` | Blocks the edit when the new text looks like a live secret: private keys, cloud and API tokens, Azure storage keys and SAS signatures, passwords in connection strings. Claude then reads the value from an environment variable or a secret store instead. |
| [`block_risky_commands.py`](../../hooks/scripts/block_risky_commands.py) | Before `Bash` | Blocks a short list of commands that are hard to undo: recursive deletes of `/`, `~` or the whole working tree, force-pushes to `main`, `master`, `release` or `production`, disk formatting, raw writes to devices, piping a download into a shell, `DROP DATABASE`. |
| [`format_on_edit.py`](../../hooks/scripts/format_on_edit.py) | After `Write`, `Edit`, `MultiEdit` | Formats the edited file with a formatter that is already installed (ruff or black, the project's own prettier, gofmt, rustfmt, csharpier, terraform fmt, bicep format). Never downloads anything and never blocks. Set `GUARDRAILS_FORMAT=0` to turn it off. |

An optional hook, [`internal_leak_guard.py`](../../hooks/scripts/internal_leak_guard.py), blocks edits that contain project-scoped internal material from `.well-architected/internal-leaks.yaml`. It is not installed by `guardrails.json`; enable it through the opt-in `internal-leaks` Claude Code marketplace plugin (`/plugin install internal-leaks@well-architected`), the settings entry in [`internal-leaks.json`](../../hooks/internal-leaks.json), or `wa create --hooks leak`. It is inert when no manifest exists. See [docs/cli/leaks.md](../cli/leaks.md).

An optional plan-drift hook, [`plan_guard.py`](../../hooks/scripts/plan_guard.py), keeps `.well-architected/plans/<task>.yaml` in context, blocks out-of-plan edits before they run, preserves the plan through compaction and checks plan drift at configurable batch/turn cadences. It forwards hook input to `wa plan guard` and emits `SessionStart`, `SubagentStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolBatch`, `Stop`, `SubagentStop`, `TaskCompleted` and `PreCompact` responses. It is not installed by `guardrails.json`; enable it through the opt-in `plan-guard` Claude Code marketplace plugin (`/plugin install plan-guard@well-architected`), the settings in [`plan-guard.json`](../../hooks/plan-guard.json), or `wa create --hooks plan` (the default project scaffold). It requires the `wa` CLI and is inert when no active plan exists. See [docs/cli/plan.md](../cli/plan.md).

Category hooks live with their category. The `azure` plugin adds
[`skills/cloud/microsoft/azure/hooks`](../../skills/cloud/microsoft/azure/hooks/hooks.json), which blocks commands that delete Azure
resources or environments.

## How they work

Claude Code passes the tool call as JSON on standard input. A hook that exits with code 2 before
a tool runs blocks the call, and its message goes back to Claude, which explains the situation to
you or changes its approach. Exit code 0 lets the call through. Every hook here exits 0 on input it
does not understand, so a hook can never break your session. See the Claude Code
[hooks reference](https://code.claude.com/docs/en/hooks) for the full contract.

## False positives

- Secret scan: add the comment `secret-scan: allow` on the line, or keep samples in files ending
  in `.example`, `.sample` or `.template`.
- Risky commands: the hook explains what it blocked; run the command yourself in your terminal if
  you mean it.
- Internal leak guard: add `internal-leak-scan: allow reason=<why>` on the line, or add a reviewed
  path with a reason to the manifest `allow` list. A reasonless suppression is itself a failure.
- Plan guard: update `.well-architected/plan-guard.yaml` actions (`deny|ask|warn`) or update the
  checked plan; out-of-plan edits, dependency changes, test deletions and unverified completion are
  reported with the plan rule that failed. It is inert unless exactly one active plan is found by
  the `auto` selector, so set `plan: <path-or-id>` when you run several plans.

## Why the file is not called hooks.json

Every plugin in this marketplace uses the repository root as its source, and Claude Code loads
a plugin's `hooks/hooks.json` automatically. A root `hooks/hooks.json` would therefore run in all
category and hook plugins. The catalog builder (`tools/repo/build_catalog.py`) copies
`guardrails.json` into the `guardrails` plugin's marketplace entry, inlines `internal-leaks.json`
into the opt-in `internal-leaks` plugin entry and `plan-guard.json` into the opt-in `plan-guard`
plugin entry, and does the same for each category's `skills/<category>/hooks/hooks.json`.

## Requirements and tests

The shared hooks need Python 3.9 or later on your `PATH` as `python3`. The internal-leak guard
needs PyYAML for YAML manifests; the plan guard requires the `wa` CLI (Node.js 22+) found through
`WA_CLI`, `wa` on `PATH`, or the checkout's built `packages/cli/dist/cli.js`.

Shared and internal-leak hook example cases live in [`hooks/checks.json`](../../hooks/checks.json)
and run with `python3 tools/repo/run_checks.py --only hooks`; the Azure hook check lives with its
category. The plan guard wrapper forwarding test lives in `tests/hooks/test_hooks.py`, and its event
and decision behavior is covered in `packages/cli/tests/plan.test.mjs`. Run repository tests with
`python3 -m unittest discover -s tests` and the CLI suite with
`node --test packages/cli/tests/*.test.mjs`.
