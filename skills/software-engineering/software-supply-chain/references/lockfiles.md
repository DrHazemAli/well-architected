# Lockfiles, frozen installs and update automation

The lockfile records the exact resolved version (and usually a hash) of every direct and
transitive dependency. Commit it, install from it in CI with the command that refuses to change
it, and let a bot propose updates as pull requests.

| Ecosystem | Lockfile the checker accepts | Frozen install in CI | Notes |
|---|---|---|---|
| npm | `package-lock.json`, `npm-shrinkwrap.json` | `npm ci` | `npm ci` fails if `package.json` and the lockfile disagree |
| Yarn | `yarn.lock` | `yarn install --frozen-lockfile` (Yarn 1), `yarn install --immutable` (Yarn 2+) | |
| pnpm | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` | |
| Bun | `bun.lock`, `bun.lockb` | `bun install --frozen-lockfile` | |
| Python (requirements) | `requirements*.txt` with `==` pins | `pip install --require-hashes -r requirements.txt` | Generate pins and `--hash` lines with a compile step; never hand-edit |
| Python (project tools) | `poetry.lock`, `uv.lock`, `pdm.lock`, `Pipfile.lock`, `pylock.toml` | `uv sync --locked`, `poetry install`, `pdm install`, `pipenv install --deploy` | |
| Go | `go.sum` | `go mod download` then `go mod verify` | `go.sum` holds checksums; versions are fixed in `go.mod` itself |
| Rust | `Cargo.lock` | `cargo build --locked` | Cargo's FAQ: the lockfile does not affect consumers of a library |
| PHP | `composer.lock` | `composer install` (never `composer update` in CI) | |

## Rules the checker applies

- A manifest that declares no dependencies needs no lockfile.
- npm and Cargo lockfiles are searched in the manifest's folder and every parent up to the scanned
  root, because workspaces keep one lockfile at the workspace root.
- A Rust library-only crate or a Composer package with `"type": "library"` without a lockfile is a
  WARN, not a FAIL: consumers resolve their own versions, but your CI should still be reproducible.
- `requirements*.txt` lines must use `==` (or `===`); options (`-r`, `-c`, `--hash`, `-e`) are skipped.

## Update automation for actions

Pinned SHAs need a bot to move them, or they silently age. Dependabot supports the
`github-actions` ecosystem (actions referenced with the `owner/repo@ref` syntax):

```yaml
# .github/dependabot.yml
version: 2
updates:
  - package-ecosystem: "github-actions"
    directory: "/"
    schedule:
      interval: "weekly"
  - package-ecosystem: "npm"
    directory: "/web"
    schedule:
      interval: "weekly"
```

Dependabot cannot update `docker://` references in workflows (GitHub's secure-use reference says
so), so track those digests another way, for example by building the image in-repository.

## Responding to a compromised upstream

1. Search every workflow for the action or package name, including composite actions.
2. If you were pinned to a SHA from before the compromise, you were not affected by a moved tag;
   confirm the SHA predates the incident.
3. Rotate any secret that a job using the compromised version could read.
4. Pin to a known-good SHA or remove the dependency; rerun `supply_chain_check.py`.
