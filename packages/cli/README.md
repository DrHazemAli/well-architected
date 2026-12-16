# well-architected-cli

The `wa` command: skill routing, deterministic checks, checked plans and a
plan-drift guard, gated commits and internal-leak scanning, agent evaluation and
audit, Git handoff, delegation, opt-in project memory, read-only MCP memory
tools, and decision guardrails. It runs on Node.js 22 or later.

The full guide, hook configuration, provider table, and exit codes live in the
repository at [`docs/cli/README.md`](https://github.com/DrHazemAli/well-architected/blob/main/docs/cli/README.md), with project scaffolding in [`docs/cli/create.md`](https://github.com/DrHazemAli/well-architected/blob/main/docs/cli/create.md) and checked plans / plan guard in [`docs/cli/plan.md`](https://github.com/DrHazemAli/well-architected/blob/main/docs/cli/plan.md).

```bash
npm install -g well-architected-cli
wa --version
wa skills route "Design an OpenAPI REST contract" --json
wa skills brief resilience-patterns
wa check run resilience-patterns retry-budget -- chain.yaml
wa gate init
wa gate check --mode commit
wa leaks init
wa leaks scan dist response.json
wa create my-app --yes --json
wa plan init orders-idempotency --objective "Make order creation idempotent"
wa plan verify orders-idempotency
wa plan check orders-idempotency
wa create --dir . --agents-md append
wa handoff --note "Verify rollback" -o HANDOFF.md
wa delegate --agent codex "Review the current changes"
wa wiki generate --json
wa wiki analyze --json
wa wiki techdocs docs techdocs
wa wiki mcp
```

Repository Wiki generation produces dependency graphs, module trees,
Mermaid-validated Markdown pages, metadata/update history and static
HTML/TechDocs exports under the configured output directory (default
`.well-architected/wiki`). `wa wiki generate --update` applies incremental
updates; `wa wiki analyze` reports changed files and affected modules without
writing pages; `wa wiki mcp` serves the Wiki workspace tools over stdio.

Run `wa` with no arguments in a terminal for an interactive, colorized prompt:
describe a task to rank skills, pick skills, categories and checks from numbered
lists, and complete commands, skill names and check ids with Tab. Ctrl+C cancels
the running command. Type `/exit`, `/quit`, `exit`, `quit` or press Ctrl+D to
leave; `wa exit` does the same for scripts. `wa skills brief <skill>` prints the
part of a skill that changes a decision, within a token budget, and
`wa check plan "<task>"` lists the checks its best skills ship. `wa check list`
and `wa check run <skill> <check> -- <args>`
run the deterministic checks that skills ship. Color is off with `NO_COLOR=1`,
`--no-color`, or when output is not a terminal. Run `wa --help` for the
command list, or `wa <command> --help` for arguments. Add `--json` for a
versioned report on stdout; diagnostics go to stderr.

Project memory is opt-in per Git checkout:

```bash
wa memory init
wa memory add "Keep the old auth path during rollout" --kind decision \
  --body docs/adr/auth-rollout.md --source docs/adr/auth-rollout.md
wa memory search "auth rollback" --json
wa mcp --repo /absolute/project/path
```

Set `WA_NO_MOTION=1` to replace terminal progress animation with static
messages. Credentials are read from environment variables by name and are never
written to project files, prompts, or audit logs.
