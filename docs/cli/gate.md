# Gate

`wa gate` runs the deterministic checks a repository configures, scoped to the files that changed or to a set of paths. It separates three moments:

- `commit`: a fast check of staged, unstaged and untracked files, wired to a pre-commit hook;
- `branch`: a check of the branch diff from a base revision plus working changes, wired to pre-push or CI;
- `scope`: a check of explicit paths, configured roots or every tracked file.

It runs the same scripts as `wa check run` and reads the same JSON. It does not reimplement any check.

## Commands

```bash
wa gate init [--mode commit|branch|scope] [--output FILE] [--force] [--json]
wa gate check [--mode commit|branch|scope] [--base REF] [--path PATH]...
              [--config FILE] [--python PATH] [--json]
```

`wa gate init` writes `.well-architected/gate.yaml` at the Git root (or `--output`). It refuses to replace an existing file unless `--force` is passed.

`wa gate check` reads `.well-architected/gate.yaml` (or `--config`), resolves the mode, computes the file scope and runs the matching checks and smoke entries. The mode from `--mode` overrides the config; the config mode overrides the default `scope`.

| Flag | Meaning |
|---|---|
| `--mode commit` | Files staged, modified in the working tree, or untracked |
| `--mode branch` | Files changed in `base...HEAD` plus working-tree changes |
| `--mode scope` | Tracked and untracked files under configured paths, or under `--path` |
| `--base REF` | Base revision for branch mode; default is config `base`, then `origin/main`, then `main` |
| `--path PATH` | Scope root or glob for scope mode; repeatable; overrides config `paths` |
| `--config FILE` | Use another gate config |
| `--python PATH` | Python interpreter for checks; default is `WA_PYTHON`, then `python3` (`python` on Windows) |
| `--json` | Write a versioned report on stdout |

Exit codes:

| Code | Meaning |
|---|---|
| `0` | Every check and smoke entry passed, or no files were in scope |
| `1` | At least one check or smoke entry failed |
| `2` | Invalid config, missing config, missing Python or a check that exited 2 |

A missing or invalid config exits `2` with a hint. `wa gate init` is the starting point.

## Configuration

`.well-architected/gate.yaml`:

```yaml
version: 1
mode: scope
base: origin/main

# Used by scope mode when --path is not passed.
paths:
  - "."

checks:
  - skill: injection-defense
    check: injection-scan
    paths:
      - "**/*.py"
      - "**/*.ts"
    files: true
    modes: [commit, branch, scope]

  - skill: schema-migrations
    check: migration-lint
    paths:
      - "**/migrations/**/*.sql"
    files: true
    args: ["--dialect", "postgres"]
    modes: [commit, branch]

  - skill: resilience-patterns
    check: retry-budget
    args: ["infra/retry-budget.yaml"]
    modes: [branch]

  - skill: checked-plan
    check: plan-contract
    paths:
      - "**/*"
    args: ["--root", ".", "--all"]
    files: false
    modes: [commit, branch, scope]

smoke:
  - id: cli-version
    command: ["node", "packages/cli/dist/cli.js", "--version"]
    expect_stdout: ["1.0.2"]
    timeout_ms: 30000
    paths: ["packages/cli/**"]
    modes: [branch]
```

### Top-level fields

| Field | Required | Meaning |
|---|---|---|
| `version` | yes | Must be `1` |
| `mode` | no | Default mode: `commit`, `branch` or `scope` (default `scope`) |
| `base` | no | Default branch base; overridden by `--base` |
| `paths` | no | Scope roots or globs for `scope` mode when `--path` is absent |
| `checks` | one of checks/smoke | Deterministic checks to run |
| `smoke` | one of checks/smoke | Runtime commands to run |

### Check fields

| Field | Required | Meaning |
|---|---|---|
| `skill` | yes | Skill that owns the check |
| `check` | yes | Check id from `wa check list` |
| `paths` | no | Globs the check applies to; omitted means every file in scope |
| `args` | no | Arguments passed before the matched files |
| `files` | no | `true` appends the matched files to `args` |
| `modes` | no | Modes where this check runs; omitted means all modes |
| `timeout_ms` | no | Process timeout; default 120000 |

A check runs when at least one file in scope matches its `paths`. If no files are in scope, the gate exits `0` without running checks. With `files: false` (the default) a matching check runs once with its fixed `args`; with `files: true` it receives the matched files after `args`. Every check receives `--json`.

### Smoke fields

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique name in the report |
| `command` | yes | Non-empty argument vector, run without a shell |
| `paths` | no | Globs that trigger the smoke entry |
| `modes` | no | Modes where this entry runs |
| `expect_stdout` | no | Strings that must appear in stdout |
| `timeout_ms` | no | Process timeout; default 60000 |

Smoke entries execute a command against the built or running artifact. They are not deterministic checks, and a failure exits `1`. Review any config before enabling it on commit: a commit hook runs on every commit. Keep smoke entries on `branch` unless they are fast and safe locally.

The full check, locator, benchmark and smoke contract is in [`docs/tools/checks.md`](../tools/checks.md).

## Wiring

Pre-commit, in `.husky/pre-commit` or `.git/hooks/pre-commit`:

```sh
wa gate check --mode commit
```

Pre-push:

```sh
wa gate check --mode branch --base origin/main
```

CI, when the workflow is enabled:

```yaml
- name: Gate
  run: wa gate check --mode branch --base "origin/${{ github.base_ref }}" --json
```

Manual scope check on a feature area:

```bash
wa gate check --mode scope --path db/migrations
```

A commit hook checks the working tree, including untracked files, because that is what the next commit may contain. A branch hook checks the committed diff plus any local changes. Scope mode is for deliberate runs over a directory or file list.

## JSON report

`wa gate check --json` writes:

```json
{
  "schema_version": 1,
  "tool": "gate",
  "ok": false,
  "mode": "commit",
  "base": null,
  "files": ["app.py"],
  "checks": [
    {
      "skill": "injection-defense",
      "check": "injection-scan",
      "status": "fail",
      "exitCode": 1,
      "findings": [
        {
          "rule": "sql-injection",
          "locator": "app.py:2",
          "severity": "FAIL",
          "message": "SQL text is built from non-constant input"
        }
      ]
    }
  ],
  "smoke": [],
  "summary": {
    "files": 1,
    "checks": 1,
    "passed": 0,
    "failed": 1,
    "invalid": 0,
    "smoke": 0,
    "smoke_passed": 0,
    "smoke_failed": 0
  }
}
```

Human output prints the same header, one line per check with `PASS` or `FAIL`, each finding as `rule locator: message`, then the summary.

## Limits

- The gate runs the checks bundled with `wa`; a check added to a project but not to the package is not discovered.
- Checks read files as text and do not execute the project; use a smoke entry for runtime behaviour.
- Config files are repository input. The gate runs the commands listed in `smoke`; treat a change to `.well-architected/gate.yaml` as a code change and review it.
- Git is required: the gate resolves the Git root, the changed paths and the branch base. It fails with exit `2` outside a checkout.
