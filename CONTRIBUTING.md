# Contributing

Thank you for helping. This repository is meant to be useful to engineers in real work, so the
bar is: correct, current, and something a senior engineer would actually do.

## Ways to contribute

- **Fix something wrong or outdated** in a skill or tool. Link the source that shows the current
  behaviour.
- **Add a skill** for a topic that is missing. Open an issue first with the
  [new skill template](.github/ISSUE_TEMPLATE/new-skill.md), so we can agree on scope and category.
- **Add a hook or a deterministic tool** that makes the skills more useful.
- **Report a problem** with the [bug template](.github/ISSUE_TEMPLATE/bug.md).

## Skills that follow published guidance

Some skills here adapt guidance that was written elsewhere. Every skill is inventoried in
[`tools/repo/originals.txt`](tools/repo/originals.txt). The subset translated from an upstream
collection is listed separately in
[`tools/repo/translation-only.txt`](tools/repo/translation-only.txt), so a reviewer can see which
text must stay faithful to its source. Translation fixes and wording fixes are welcome; rewrites,
new sections, new examples and restructuring are not. Check a translation fix with
`python3 tools/repo/check_translation.py <original file> <translated file>`.

When a topic needs more than the source covers, add a new skill and cross-link the two under
`Related skills`. That keeps the adapted text intact and puts your work where people can find it.

## Writing a skill

1. Scaffold it: `python3 tools/repo/new_skill.py <category> <skill-name>`.
2. Write the description first: what it does and when to use it, in the words people type.
3. Keep `SKILL.md` under 500 lines; move depth into `references/`.
4. Cite the pages you relied on in `## Sources`. Do not include anything you could not confirm.
5. Give it a `## Workflow`, runnable `## Examples` and a `## Verification` table. Where a check
   can be deterministic, ship it: a script in `scripts/` built from
   [`templates/tool/`](templates/tool/), example inputs in `assets/examples/`, and a
   `checks.json` next to `SKILL.md` with at least a passing, a failing and an invalid-input case.
   `python3 tools/repo/run_checks.py --only <skill-name>` runs them and also checks that output is
   deterministic and that `--json` follows the contract. Where no tool can prove a step, say so in
   the Verification table.
   Every finding must carry `rule` and a locator, and new checks declare `"contract": 2` in `checks.json`; see [`docs/tools/checks.md`](docs/tools/checks.md).
   Keep those headings exact: `wa skills brief` looks for `## When to use`,
   `## When not to use`, `## Decision guide`, `## Checklist` and `## Verification`, and a skill
   without them is read from the top instead of by value.
6. Regenerate the catalog: `python3 tools/repo/build_catalog.py`. To help `wa skills route` find
   an original skill without editing it, add phrases to [`skills/routing.yaml`](skills/routing.yaml).

## Commit standards

Commits follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```text
feat(api): add cursor pagination
fix(cart): reject negative quantity
docs(readme): clarify install
```

Allowed types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`,
`chore` and `revert`. Keep the header within 72 characters, one logical change per commit, and put
`BREAKING CHANGE:` in the footer when `!` marks a break. The `commit-standards` skill has the full
rule and examples.

Install the root hook once with `npm install`; the `prepare` script runs Husky. The
`.husky/commit-msg` hook calls `skills/software-engineering/commit-standards/scripts/commit_lint.py`.
Use `git commit --no-verify` only for an emergency, and expect CI to run the same lint.

## Before you open a pull request

```bash
npm ci
python3 skills/tools-integrations/husky/scripts/husky_check.py .
python3 tools/repo/validate_skills.py
python3 tools/repo/build_catalog.py --check
python3 tools/repo/run_checks.py
python3 -m unittest discover -s tests
npm --prefix packages/cli ci
npm --prefix packages/cli run build
node --test packages/cli/tests/*.test.mjs
python3 tools/repo/audit_coverage.py
node packages/cli/scripts/route-coverage.mjs
```

- [ ] The checks above pass.
- [ ] New code runs and examples are current; versions are named where behaviour changed.
- [ ] No secrets, internal hostnames or customer data in examples.
- [ ] Hooks and tools use the standard library (plus PyYAML for YAML), make no network calls,
      and have cases in a `checks.json`.
- [ ] Text is your own wording. Quote other authors only briefly, with attribution.

## Licence

By contributing you agree that your contribution is released under the [MIT License](LICENSE).
Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
