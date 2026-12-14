# Changelog

All notable changes to this repository. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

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

[1.0.0]: https://github.com/DrHazemAli/well-architected/releases/tag/v1.0.0
