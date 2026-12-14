# Tools

Deterministic tools give the same answer for the same input, so coding agents can run them instead of
estimating. They use the Python standard library (plus PyYAML where the input is YAML), and exit
non-zero when a check fails, so they also work as CI gates. Apart from the repository link checker,
none of them touches the network.

## Shared tools

| Tool | What it does |
|---|---|
| [`slo_calculator.py`](slo_calculator.py) | Error budgets, burn rates, budget remaining and multi-window burn-rate alert thresholds for an SLO |

## Category tools

| Tool | What it does |
|---|---|
| [`skills/cloud/microsoft/azure/tools/waf_scorecard.py`](../skills/cloud/microsoft/azure/tools/waf_scorecard.py) | Scores a workload per Well-Architected pillar from a YAML checklist; `--min` fails a build below a score |
| [`skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py`](../skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py) | Passes or fails a release on AI evaluation metrics against thresholds |
| [`skills/enterprise-architecture/tools/adr_new.py`](../skills/enterprise-architecture/tools/adr_new.py) | Creates the next numbered ADR from the repository's template |
| [`skills/mission-critical/mission-critical-architecture/scripts/composite_slo.py`](../skills/mission-critical/mission-critical-architecture/scripts/composite_slo.py) | Composite availability for serial chains, redundant copies and multi-stamp flows |

## Skill checks

Skills keep their own checks in `scripts/` and list them in a `checks.json` next to `SKILL.md`:
55 checks across 50 skills, plus the Azure hook and shared guardrail checks, for example `retry_budget.py` (retry storms and deadlines),
`migration_lint.py` (locking DDL), `openapi_diff.py` (breaking API changes), `brief_check.py`
(underspecified requests) and `reuse_scan.py` (duplicates and overlapping dependencies). The
[catalog](../CATALOG.md) lists every one. Run one with `wa check run <skill> <check> -- <args>`
or `python3 <skill>/scripts/<tool>.py --help`.

Every check prints `PASS:`, `FAIL:` or `RESULT:` on its first line, exits `0` for pass, `1` when
a gate fails and `2` for invalid input, and with `--json` prints
`{"schema_version": 1, "tool": "<check id>", "ok": <bool>, ...}`.

## Repository tools

| Tool | What it does |
|---|---|
| [`repo/validate_skills.py`](repo/validate_skills.py) | Checks every skill's frontmatter, naming, category and size, and every relative link |
| [`repo/build_catalog.py`](repo/build_catalog.py) | Generates `.claude-plugin/marketplace.json`, `CATALOG.md` and `skills/index.json` (with each skill's checks and the phrases in `skills/routing.yaml`); `--check` fails when they are stale |
| [`repo/run_checks.py`](repo/run_checks.py) | Runs every case in every `checks.json`, twice, and fails on a wrong exit code or output, non-deterministic output, or a broken `--json` contract; `--only <skill>` runs one |
| [`repo/audit_coverage.py`](repo/audit_coverage.py) | Checks that every skill is in `originals.txt`, `skills/index.json`, the Claude marketplace, `CATALOG.md` and the bundled CLI tree |
| [`packages/cli/scripts/route-coverage.mjs`](../packages/cli/scripts/route-coverage.mjs) | Routes every skill name and fails if any skill is missing from the top five candidates |
| [`repo/new_skill.py`](repo/new_skill.py) | Scaffolds a new skill from `templates/skill` |
| [`repo/check_translation.py`](repo/check_translation.py) | Confirms a translated original skill changed only its Chinese lines |
| [`repo/skill_overlap.py`](repo/skill_overlap.py) | Reports duplicated prose and code between skills, retrieval collisions that make routing ambiguous, tag hubs, stated RPO/RTO/availability targets and the largest files; `--fail` gates on duplicated text |
| [`repo/verify_sources.py`](repo/verify_sources.py) | Fetches every `## Sources` link and sorts the answers into ok, moved, dead, blocked and unreachable, with a seven-day cache; `--fail` gates on dead links |

### Reading the overlap report

`skill_overlap.py` answers two questions without a model. **Duplicated text** is
the same paragraph or code block in two skills: it costs context twice and drifts
apart over time. **Retrieval collisions** are pairs that share name, tag and
description words, weighted the way `wa skills route` weights them, so the pair
is a prediction of the task where one skill hides the other. A collision is not a
defect: it says to sharpen the descriptions or add the distinguishing phrase to
[`skills/routing.yaml`](../skills/routing.yaml). The tag-hub list shows the terms
doing the pulling, and the stated-target list catches a skill that promises a
different RPO, RTO or availability number from the rest of the library.

Start a new tool from [`templates/tool/`](../templates/tool/).
