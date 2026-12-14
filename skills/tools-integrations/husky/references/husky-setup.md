# Husky setup: v9, hook templates and CI parity

Husky v9 installs a Git hooks path at `.husky/_` and runs the committed files in `.husky/`. The
setup is intentionally small: one root `prepare` script, one dependency, one directory.

## Install

From the repository root:

```bash
npm install --save-dev husky
npm pkg set scripts.prepare="husky"
npm run prepare
git config --get core.hooksPath     # .husky/_
```

`npm install` triggers `prepare`; `npm ci` also triggers it. A fresh clone has no hooks until one
of those runs.

## The commit-msg hook

```sh
#!/usr/bin/env sh
python3 skills/software-engineering/commit-standards/scripts/commit_lint.py "$1"
```

```bash
chmod +x .husky/commit-msg
```

The `$1` is the path to Git's commit message file. The linter reads it and exits non-zero to reject
the commit.

## A pre-commit hook that stays fast

```sh
#!/usr/bin/env sh
npx lint-staged
```

`lint-staged` runs formatters and linters only on staged files. Keep the hook under a few seconds;
move a full test suite to `pre-push` or CI.

## A pre-push hook for the expensive checks

```sh
#!/usr/bin/env sh
npm run test:unit
```

A pre-push hook is a better place for a slow check because it runs once per push, not once per
commit. Even here, CI remains the authority.

## What changed in Husky v9

| Old pattern | v9 pattern |
|---|---|
| `"prepare": "husky install"` | `"prepare": "husky"` |
| `npx husky add .husky/commit-msg '...'` | Create `.husky/commit-msg` directly |
| `.husky/_/husky.sh` sourced by hand | Husky runs the hook wrapper |
| `.huskyrc` / `HUSKY_GIT_PARAMS` | Not needed; hooks receive normal Git arguments |

Check the installed version with `npx husky --version` before copying an old tutorial.

## CI parity

A local hook is bypassable. Run the same script in CI:

```bash
python3 tools/repo/validate_skills.py
python3 tools/repo/audit_coverage.py
python3 tools/repo/run_checks.py
```

For commit messages, CI can lint the pull request's commits:

```bash
git log --format=%H origin/main..HEAD | while read -r sha; do
  git show -s --format=%B "$sha" > /tmp/commit-msg
  python3 skills/software-engineering/commit-standards/scripts/commit_lint.py /tmp/commit-msg
done
```

Use the host's CI syntax for the loop; the point is that the same linter runs outside the hook.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Hook does not run | Dependencies not installed | Run `npm install` or `npm ci` |
| Hook does not run | `core.hooksPath` is not `.husky/_` | Run `npm run prepare` |
| Hook is skipped on Unix | Hook file is not executable | `chmod +x .husky/<hook>` |
| Hook fails on Windows/WSL | CRLF line endings | Convert the hook to LF |
| Hook takes seconds | Full test suite in `pre-commit` | Move it to `pre-push` or CI |
| Hook blocks a legitimate emergency | The check is unconditional | Use `--no-verify`, then run the check manually; CI still runs it |
| Hook references a deleted script | Refactor left a stale path | Update the hook or restore the script |
| `.husky/_` changes keep appearing | Generated directory | Do not edit it; commit only `.husky/<hook>` |

## What the checker validates

`scripts/husky_check.py REPO` checks:

- `package.json` exists and is valid JSON.
- `scripts.prepare` contains `husky`.
- `husky` is in dependencies or devDependencies.
- `.husky` exists and has at least one hook file.
- Every hook is non-empty, starts with `#!`, and is executable.
- A hook that calls a `.py`, `.js`, `.mjs`, `.cjs` or `.sh` file references a file that exists.

It does not run the hooks or prove that the checks inside them are useful.

## Sources

- [Husky: get started](https://typicode.github.io/husky/get-started.html)
- [Husky documentation](https://typicode.github.io/husky/)
- [Git: Customizing Git — Git Hooks](https://git-scm.com/book/en/v2/Customizing-Git-Git-Hooks)
- [npm: Life cycle scripts](https://docs.npmjs.com/cli/v10/using-npm/scripts#life-cycle-scripts)
- [lint-staged](https://github.com/lint-staged/lint-staged)
