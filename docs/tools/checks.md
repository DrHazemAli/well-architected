# Check rules and evidence layers

This page defines what a deterministic check is allowed to claim, how its output is validated, how the seeded-defect benchmark measures it, and where runtime smoke testing takes over.

The rule is simple: a deterministic check owns anything that can be stated mechanically; a model or a human owns intent; a smoke test owns the running system. No layer is asked to do another layer's job.

## The three layers

| Layer | Owns | Contract | Gate behaviour |
|---|---|---|---|
| Deterministic check | A rule that can be stated mechanically: a forbidden pattern, a required section, a referenced file, a lock rule, an arithmetic limit | Same input, same exit code, byte-identical output; JSON report; no network, no clock, no user-code execution | Gate on commit, branch or scope |
| Model or human review | Intent: does the documentation match what the code is trying to do, is this trade-off acceptable, is the requirement understood | Advisory findings with evidence | Never the only gate |
| Runtime smoke test | Behaviour of the built or running thing: generated SQL, interpolated config, live migrations, dependency resolution | Explicit command, expected exit code and expected output | Runs after build or deploy, or in branch mode |

A check without a rule and a location is an opinion. A smoke test that is not executing anything is still a document. Keep them separate.

## Deterministic check contract

Every check declares its id, script, summary, usage and cases in `checks.json` next to the skill:

```json
{
  "id": "migration-lint",
  "script": "scripts/migration_lint.py",
  "summary": "Flags SQL migration statements that lock busy tables.",
  "usage": "PATH [PATH ...] [--dialect postgres|mysql] [--json]",
  "contract": 2,
  "cases": [
    { "name": "naive migration fails", "args": ["assets/examples/pg-risky.sql"], "exit": 1 }
  ]
}
```

The process contract is unchanged:

- First line is `PASS:`, `FAIL:` or `RESULT:`.
- Exit `0` passes, `1` fails a gate, `2` is invalid input.
- `--json` writes one object with `schema_version` 1, `tool` (the check id), `ok`, and the check's own fields.
- Standard library only (plus PyYAML where the input is YAML), no network, no clock, no randomness, no execution of the user's code.

### Contract v2: rule and locator

A check that declares `"contract": 2` promises that every item in `findings` or `gate_findings` is an object with:

- `rule`: a non-empty rule id;
- a locator: one of
  - `file` and a non-zero `line`, rendered as `file:line`;
  - `locator`;
  - `path`;
  - `where`;
  - `metric`;
  - `workload`;
  - `example`.

`severity` and `message` are still expected on every finding. Structured checks point at the field, workload, metric or request they mean; text checks point at a file and line. A finding that cannot name its rule and its location does not satisfy contract v2.

`tools/repo/finding_contract.py` is the single definition of how a rule and a locator are read. `tools/repo/run_checks.py` validates every finding of a contract v2 check and fails the run when one is missing. The seeded-defect benchmark and the CLI gate use the same definition.

Checks migrate by adding `"contract": 2` after their findings meet the contract. New checks must declare it. There are 21 contract v2 checks; the seeded benchmark currently covers 18 of them (the remaining v2 checks still emit rule+locator findings, and the rest keep the v1 report shape until migrated).

### Interpreter and timeouts

A check that needs a newer Python declares `"python_min": "3.11"` in `checks.json`. `run_checks.py` reports a clear failure when the running interpreter is older instead of an unexplained exit 2. `reuse-scan` is the current example because it reads `pyproject.toml` with `tomllib`.

## Seeded-defect benchmark

The 467 deterministic runs (example cases plus `--json` contract checks) in `checks.json` prove each check's own contract. They do not prove that the check catches a realistic defect in a copy of the workspace, nor do they measure false positives on a clean baseline.

`tools/repo/seed_benchmark.py` does that. The manifest `tools/repo/seeded-defects.json` pairs eighteen deliberate defects with their clean counterparts:

```bash
python3 tools/repo/seed_benchmark.py
python3 tools/repo/seed_benchmark.py --only blocking-index --json
```

For each defect the runner copies the skill folder to a temporary directory, runs the owning check on the seeded defect and on the clean baseline, and records:

- **detected**: the expected rule appeared;
- **located**: the finding's canonical locator contains the expected location;
- **clean**: the clean baseline passed with no FAIL finding;
- **false positives**: FAIL findings in the clean baseline.

The run fails unless every defect is detected, located and clean. Current result:

```
18 defects, 18 detected, 18 located, 18 clean baselines, 0 false positives
```

Add a defect by adding a fixture pair under the skill's `assets/examples/`, adding one entry to `seeded-defects.json`, and keeping the expected rule and locator in the entry. The benchmark uses only contract v2 checks.

## Runtime smoke tests

Deterministic checks read files as text. They do not see generated SQL, interpolated configuration, dependency resolution, runtime injection, or the result of a migration against a live engine. That is the smoke layer.

`smoke.json` at the repository root (or next to a skill) declares commands:

```json
{
  "schema_version": 1,
  "smoke": [
    {
      "id": "cli-version",
      "command": ["node", "packages/cli/dist/cli.js", "--version"],
      "expect_exit": 0,
      "expect_stdout": ["1.0.2"],
      "timeout_ms": 30000
    }
  ]
}
```

Run it with:

```bash
npm --prefix packages/cli run build     # when the smoke test exercises the CLI
python3 tools/repo/run_smoke.py
python3 tools/repo/run_smoke.py --json
```

Commands run without a shell, with a timeout. Exit `0` passes, `1` fails, `2` is an invalid manifest. Start a new manifest from [`templates/smoke/smoke.json`](../../templates/smoke/smoke.json).

Use a smoke test when a skill changes runtime behaviour: migrations, deployment, authorization, configuration, queues or tenancy. Do not move a smoke test into `checks.json`; it would break the deterministic contract because time, ports and the environment are real. The `internal-leak-scan` skill is a worked example: capture a response with a smoke test, then scan the capture deterministically; see [docs/cli/leaks.md](../cli/leaks.md).

## Where the gate fits

`wa gate check` runs the deterministic checks listed in `.well-architected/gate.yaml` and, when configured, the smoke entries, filtered by the files in scope:

- `commit`: staged, unstaged and untracked files;
- `branch`: files changed from the base revision, plus working changes;
- `scope`: the configured paths or every tracked file.

See [`docs/cli/gate.md`](../cli/gate.md) for the configuration, modes and wiring. The gate is a consumer of the contract, not a second checker: it runs the same scripts and reads the same JSON.

## Adding a check

1. Scaffold the skill and put the script in `scripts/`.
2. Make the script deterministic and keep it standard-library only.
3. Emit `rule` and a locator on every finding, and declare `"contract": 2` in `checks.json`.
4. Add passing, failing and invalid cases to `checks.json`.
5. Add `python_min` if the script needs a specific interpreter.
6. Run `python3 tools/repo/run_checks.py --only <skill>` and `python3 tools/repo/seed_benchmark.py` if the check joins the benchmark.
7. Add a smoke entry only if the behaviour can be proven against a running artifact.
