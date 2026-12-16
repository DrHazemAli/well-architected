# Changelog

All notable changes to this repository. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [1.0.2] - 2026-12-16

### Added

- **Checked-plan contract**: `checked-plan` skill and deterministic `plan-contract` check binding a
  task to architecture decisions, lifecycle gates, hard constraints, verifications, declared files
  and proof artifacts.
- **`wa plan` CLI**: `init`, `brief`, `verify`, `check` and `guard`, with proof capture, stale-proof
  detection, Git changed-file scope and a plan guard hook.
- **Bounded-uncertainty clock skills**: `bounded-uncertainty-clock` with `clock-contract` and
  `clock-trace` checks for TrueTime/ClockBound-style intervals, commit-wait, PTP/NTP/chrony bounds,
  fail-closed sync states and HLC causality.
- **Durable append log skill**: `durable-append-log` with `log-plan` for checksum/torn-tail framing,
  O_DIRECT/O_SYNC/io_uring/NVMe FUA/Flush semantics, group-commit arithmetic, retention and ACK
  durability.
- **Massive durable realtime data plane skill**: `rt-massive-durable-dataplane` with
  `dataplane-budget` and `wire-contract` checks for shard arithmetic, bounded ordering, backpressure,
  zero-gap fan-out and TCP/TLS/WebSocket/QUIC/HTTP3/WebTransport claims.
- **Server-side rendering skill**: `server-side-rendering` with `ssr-contract` for rendering modes,
  streaming/status/Suspense, hydration, cache/Vary/Set-Cookie boundaries, Server Action security,
  CSP/Trusted Types, PPR/Cache Components and Core Web Vitals budgets.
- **Catalog, marketplace and documentation**: regenerated catalog/index/marketplace for 143
  skills, 63 skill checks, 18 seeded defects and the opt-in hook plugins; added CLI, hook, create
  and check documentation for checked plans and the four new skills; version paths updated to 1.0.2.
- **Plan-drift hook and decision model**: configurable deterministic and optional semantic drift
  checks per tool/batch/turn/task/compaction via `hooks/plan-guard.json`, plus the opt-in
  `plan-guard` Claude Code marketplace plugin and `wa create --hooks plan` wiring.

## [1.0.1] - 2026-12-15

### Added

- **`wa gate`**: configurable deterministic checks on commit, branch or scope, with a typed config at
  `.well-architected/gate.yaml`, JSON reports, smoke entries and a Husky pre-commit hook.
- **`internal-leak-scan` skill**: deterministic project-scoped scan for internal paths, folders,
  object keys, values and patterns in build outputs, responses and logs, with masked findings,
  reason-required suppressions, contract v2 findings and a seeded benchmark defect.
- **`wa leaks` CLI**: `wa leaks init` and `wa leaks scan`, backed by the `internal-leak-scan` skill.
- **Optional internal-leak edit hook**: `hooks/scripts/internal_leak_guard.py` with
  `hooks/internal-leaks.json`, inert without a manifest.
- **Check contract v2**: `rule` plus locator enforcement in `run_checks.py`, `python_min`, the
  seeded-defect benchmark, the smoke runner and documentation in `docs/tools/checks.md`,
  `docs/cli/gate.md` and `docs/cli/leaks.md`.
- **`wa create`**: interactive and non-interactive project scaffolding with framework detection
  and evidence, architecture fit recommendation, template assets, AGENTS.md create/append/none,
  selective hook installation with settings merge, gate/leak configs, executable pre-commit hook
  and a versioned `--json` report. See `docs/cli/create.md`.
- **`internal-leaks` Claude Code marketplace plugin**: opt-in plugin wrapping
  `hooks/internal-leaks.json`; inert without a project manifest.
- **Domain documentation layout**: guides grouped under `docs/cli/`, `docs/hooks/` and
  `docs/tools/` with short pointer stubs at `hooks/README.md` and `tools/README.md`.

## [1.0.0] - 2026-12-14

### Initial release

- **137 skills in 14 categories**, covering software design, enterprise architecture, software
  engineering, cybersecurity, networking, operations and cost, data recovery, mission-critical
  systems, Microsoft Azure, Microsoft Foundry, development stacks, programming languages, domain
  applications, and tools and integrations.
- **50 skills ship 55 deterministic checks**, plus the Azure hook check and the shared guardrail
  checks. Every check is a Python script with the same output contract and JSON mode.
- **`wa` CLI**: skill routing, briefs, check planning and execution, handoff, project memory,
  guardrails, evaluation, review and audit commands, with an interactive prompt.
- **Claude Code marketplace**: 15 plugins across the 14 categories plus a guardrails plugin, with
  every skill listed in `.claude-plugin/marketplace.json`.
- **Husky v9 commit gate**: a root `prepare` script and a `commit-msg` hook that enforces the
  Conventional Commits standard in `commit-standards`.
- **Guardrail hooks**: secret scanning, destructive-command blocking, format on edit, and the Azure
  destructive-command hook.
- **Repository tooling**: skill validator, catalog and marketplace generator, deterministic check
  runner, coverage audit, source-link verifier, overlap report, skill scaffolder and translation
  checker.
- **Templates, tests and CI**: skill, hook and tool templates; Python and CLI test suites; GitHub
  Actions for validation, checks, coverage, the marketplace and source links.
- **Documentation**: README, CLI guide, skill catalog, contributing guide, security policy, author's
  note and machine-readable skill index.

[1.0.2]: https://github.com/DrHazemAli/well-architected/releases/tag/v1.0.2
[1.0.1]: https://github.com/DrHazemAli/well-architected/releases/tag/v1.0.1
[1.0.0]: https://github.com/DrHazemAli/well-architected/releases/tag/v1.0.0
