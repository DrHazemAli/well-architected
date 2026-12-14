---
name: software-supply-chain
description: >-
  Hardens the software supply chain of a repository: GitHub Actions pinned to full commit SHAs,
  least-privilege workflow tokens, committed lockfiles and frozen installs for npm, Python, Go,
  Cargo and Composer, CycloneDX SBOMs with a license allowlist, and SLSA build provenance, with a
  deterministic checker for unpinned actions, missing permissions blocks, missing lockfiles and
  disallowed licenses. Use when the user asks about supply chain security, pinning GitHub Actions,
  "uses: actions/checkout@v4", GITHUB_TOKEN permissions, lockfiles, dependency confusion, SBOM,
  CycloneDX, license compliance, SLSA or provenance.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "supply chain, github actions, sha pinning, permissions, lockfiles, sbom, cyclonedx, spdx, licenses, slsa, provenance"
---

# Software Supply Chain

Most of what runs in a build was written by someone else: actions, base images, packages and
their transitive dependencies. A healthy supply chain makes every one of those inputs immutable
(pinned by hash, recorded in a lockfile), gives each build step only the permissions it needs,
records what went into the artifact (an SBOM) and how it was built (provenance), and checks all
of that in CI so drift fails a build instead of reaching production.

## When to use

- Writing or reviewing GitHub Actions workflows, composite actions or reusable workflows.
- Adding a dependency, a new package manager or a new service to a monorepo.
- Producing or gating on an SBOM, or answering "which licenses do we ship?".
- Planning build provenance (SLSA) or responding to a compromised upstream action or package.

## When not to use

- Pipeline design, environments and deployment strategies: use `devops-cicd`.
- Application-level vulnerabilities (injection, auth flaws): use `security-practices`.
- Compliance frameworks and threat models across the estate: use `threat-modeling-compliance`.
- Choosing whether to take a dependency at all, or keeping it compatible: use `reuse-and-compatibility`.
- Tagging and publishing your own releases: use `release-versioning`.

## Core principles

1. **Pin by content, not by name.** A tag or branch can be moved to new code; a full 40-character
   commit SHA (or an image `@sha256:` digest) cannot be changed without a hash collision. GitHub's
   own hardening guidance says to pin actions to a full-length commit SHA, and to check that the
   SHA comes from the action's repository, not a fork.
2. **Lock every dependency graph.** Commit the lockfile and install with the frozen command in CI,
   so the build uses exactly the versions that were reviewed. Ranges in a manifest are intent;
   the lockfile is the fact.
3. **Least privilege for the build.** Set the workflow `GITHUB_TOKEN` to read-only by default
   (`permissions: contents: read`) and grant write scopes per job. Never run untrusted pull
   request code with secrets (`pull_request_target` plus a checkout of the PR head).
4. **Know what you ship.** Generate a CycloneDX (or SPDX) SBOM from the build, keep it with the
   artifact, and gate licenses against an explicit allowlist instead of reading them by hand.
5. **Prove how it was built.** Build on a hosted platform that emits signed provenance; SLSA Build
   L1 means provenance exists, L2 adds a hosted build platform with signed provenance, L3 adds
   hardened, isolated builds.
6. **Update deliberately.** Pins and locks do not mean frozen forever: let Dependabot or Renovate
   propose updates as reviewable pull requests, and review them like code.
7. **Fail in CI, not in review.** Each rule above is mechanical, so a checker in CI enforces it on
   every change; reviewers then spend time on what tools cannot judge.

## Workflow

1. **Inventory inputs.** List workflows (`.github/workflows/`), composite actions (`action.yml`),
   container base images, and every manifest (`package.json`, `pyproject.toml`,
   `requirements*.txt`, `go.mod`, `Cargo.toml`, `composer.json`).
2. **Run the checker** on the repository root:
   `python3 scripts/supply_chain_check.py . --missing-permissions fail`
   (or `wa check run software-supply-chain supply-chain-check -- .`). Every FAIL is a concrete
   file and line.
3. **Pin actions.** Replace each `@v4` or `@main` with the full commit SHA of that release and keep
   the version in a trailing comment (`# v4.2.2`) so update bots and humans can read it. Pin
   `docker://` actions and base images by digest. Treat third-party reusable workflows the same way.
4. **Scope tokens.** Add `permissions: contents: read` at the top of each workflow; add write scopes
   (`packages: write`, `id-token: write` for OIDC) only on the job that needs them.
5. **Lock dependencies.** Generate and commit the lockfile, then switch CI to frozen installs
   (see [references/lockfiles.md](references/lockfiles.md)).
6. **Generate and gate the SBOM.** Produce CycloneDX JSON in the build, keep a license allowlist
   in the repository, and run
   `python3 scripts/supply_chain_check.py . --sbom bom.cdx.json --license-allowlist licenses.txt`.
7. **Add provenance** with your build platform's attestation feature, and verify it where you
   deploy; provenance nobody checks protects nobody.
8. **Automate updates.** Enable Dependabot or Renovate for both the package ecosystems and
   `github-actions`, and rerun the checker in CI on every pull request.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| A third-party action is referenced by tag or branch | Full 40-character commit SHA plus a `# vX.Y.Z` comment | Tags and branches are mutable; a SHA is not |
| The action is GitHub's own (`actions/*`) and policy accepts tags | SHA anyway, or `--trust-owner actions` as a documented exception | GitHub advises tags only if you trust the creator; the exception should be explicit |
| The repository supports GitHub's workflow dependency lockfiles | Adopt the lockfile | GitHub's guide calls it the strongest protection, superseding SHA pinning for repositories that adopt it |
| A job only reads code | `permissions: contents: read` | A leaked token can then not push or publish |
| A workflow must comment on fork PRs | `pull_request_target` without checking out PR code, or `workflow_run` on a read-only build | The base repository's secrets are present in `pull_request_target` |
| A library crate or package | Commit the lockfile for CI anyway | Consumers ignore it, but your CI and contributors build reproducibly |
| An SBOM license is an expression (`A OR B`) | Allow when one side is allowed; `AND` needs both | SPDX expression semantics |
| A component has no license data | Block until someone clears it | Unknown is not permissive |

## Examples

### A hardened workflow (YAML)

```yaml
permissions:
  contents: read                      # read-only default for every job

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<40-char-sha>   # vX.Y.Z — keep the version readable
      - run: npm ci                           # frozen install from package-lock.json
  publish:
    needs: test
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write                 # only the job that publishes gets write
```

`assets/examples/project-pinned/.github/workflows/ci.yml` is the full, checkable version.

### Checking a drifted repository

```text
$ python3 scripts/supply_chain_check.py assets/examples/project-unpinned
FAIL: supply chain of project-unpinned: 9 fail, 3 warn
scanned 1 workflow/action files (5 uses), 3 manifests, 0 SBOM components
[FAIL] missing-lockfile: cli/Cargo.toml: binary crate with dependencies but no Cargo.lock; builds are not reproducible
[FAIL] missing-lockfile: web/package.json: dependencies declared but no package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml or bun.lock(b); installs resolve fresh versions
[FAIL] missing-ref: .github/workflows/release.yml:21: some-org/publish has no @ref; pin a full 40-character commit SHA
[FAIL] unpinned-action: .github/workflows/release.yml:13: actions/checkout@v4 is pinned to a tag or branch, not a full 40-character commit SHA
[FAIL] unpinned-action: .github/workflows/release.yml:14: some-org/setup-tool@main is pinned to a tag or branch, not a full 40-character commit SHA
[FAIL] unpinned-action: .github/workflows/release.yml:15: other-org/deploy-action@a1b2c3d is pinned to a short SHA, not a full 40-character commit SHA
[FAIL] unpinned-docker: .github/workflows/release.yml:16: docker://alpine:3.20 has no @sha256 digest; a tag can be re-pointed
[FAIL] unpinned-requirement: tools/requirements.txt:2: 'requests>=2.31' is not pinned with ==; installs can pick a new release
[FAIL] unpinned-requirement: tools/requirements.txt:3: 'pyyaml' is not pinned with ==; installs can pick a new release
[WARN] broad-permissions: .github/workflows/release.yml job publish: permissions: write-all; grant only the scopes this job needs
[WARN] missing-permissions: .github/workflows/release.yml: no top-level permissions block and job(s) build set none; start from `permissions: contents: read` and widen per job
[WARN] pull-request-target: .github/workflows/release.yml: triggers on pull_request_target, which runs with the base repository's token and secrets; never check out or run the pull request's code in it
```

### Gating SBOM licenses

CycloneDX JSON records licenses as `components[].licenses[]`, each either
`{"license": {"id": "MIT"}}`, `{"license": {"name": "..."}}` or `{"expression": "..."}`.

```text
$ python3 scripts/supply_chain_check.py assets/examples/project-pinned \
    --sbom assets/examples/sbom-violations.cdx.json --license-allowlist assets/examples/allowlist.txt
FAIL: supply chain of project-pinned: 5 fail, 0 warn
scanned 1 workflow/action files (4 uses), 3 manifests, 6 SBOM components
[FAIL] license-missing: sbom mystery-lib@0.0.1: no licenses; the component cannot be cleared
[FAIL] license-not-allowed: sbom both-required@0.4.0: 'MIT AND (LGPL-2.1-or-later OR GPL-3.0-only)' is not satisfied by the allowlist (rejected: GPL-3.0-only, LGPL-2.1-or-later)
[FAIL] license-not-allowed: sbom copyleft-lib@3.1.0: license id 'AGPL-3.0-only' is not in the allowlist
[FAIL] license-not-allowed: sbom vendor-sdk@5.0.0: license name 'Vendor Commercial License' is not in the allowlist
[FAIL] license-unparsed: sbom typo-lib@1.0.0: 'MIT or Apache-2.0': unexpected or
```

The last line is deliberate: SPDX operators are case-sensitive, so `or` is not an operator. The
allowlist in `assets/examples/allowlist.txt` is an example policy, not legal advice; your legal
or open-source office owns the real one.

## Patterns and anti-patterns

```text
✅ Do: uses: actions/checkout@<full 40-char SHA>  # vX.Y.Z
❌ Don't: uses: actions/checkout@v4 or @main; whoever controls the tag controls your build.

✅ Do: permissions: contents: read at the top; write scopes on the one job that publishes.
❌ Don't: omit permissions (repository default applies) or use permissions: write-all.

✅ Do: commit package-lock.json / go.sum / Cargo.lock and run npm ci, go mod verify, cargo build --locked.
❌ Don't: run npm install in CI; it may rewrite the lockfile and pick new versions.

✅ Do: requirements.txt with name==version and --hash lines, installed with pip install --require-hashes.
❌ Don't: requests>=2 in production requirements; the next release ships without review.

✅ Do: gate SBOM licenses against a reviewed allowlist; block components with no license data.
❌ Don't: treat "no license found" as permissive.

✅ Do: pull_request_target only for metadata tasks, never with a checkout of the PR head.
❌ Don't: check out and build fork code in a job that has secrets.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `supply-chain-check` | `python3 scripts/supply_chain_check.py DIR [--sbom BOM.json --license-allowlist FILE] [--missing-permissions fail] [--trust-owner OWNER] [--json]` | Every `uses:` in workflows and composite actions is a full commit SHA, local path or digest-pinned image; each workflow scopes its token; manifests that declare dependencies have a lockfile (or exact pins); SBOM licenses satisfy the allowlist under SPDX expression rules | That a SHA belongs to the action's own repository rather than a fork, that pinned code is benign, that lockfiles are current, that dependencies are free of known vulnerabilities, that SBOM license data is correct, or that provenance exists; manifests are parsed with heuristics (see the script docstring) |

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input (missing directory, unreadable or
non-CycloneDX SBOM, allowlist without SBOM). Run it on every pull request; pair it with a
vulnerability scanner (Dependabot alerts, `npm audit`, `pip-audit`, `govulncheck`) for known CVEs.

## Checklist

- [ ] `supply_chain_check.py` reports no FAIL with `--missing-permissions fail`.
- [ ] Every third-party action and reusable workflow is pinned to a full commit SHA with a version comment.
- [ ] Every workflow sets `permissions:` at the top (read-only) and widens it per job.
- [ ] No job that checks out pull request code runs on `pull_request_target`.
- [ ] Every manifest has a committed lockfile and CI installs with the frozen command.
- [ ] The build produces a CycloneDX SBOM that passes the license allowlist.
- [ ] Release artifacts carry signed provenance that deploy verifies.
- [ ] Dependabot or Renovate covers package ecosystems and `github-actions`.

## Sharp edges

- **SHA from a fork** — symptom: a pinned SHA that is not on the action's repository. Cause: a SHA
  copied from a fork or PR. Fix: take the SHA from the action's own release page or tag.
- **Pinned action, unpinned internals** — symptom: a SHA-pinned action that downloads `latest`
  binaries or uses an unpinned Docker image. Fix: read the action's source before you pin it;
  prefer actions that pin their own dependencies.
- **Lockfile in the wrong folder** — symptom: CI installs fresh versions in a workspace package.
  Cause: the lockfile lives in another workspace root. The checker accepts a lockfile in any parent
  up to the scanned root; CI must run the install there too.
- **`npm install` in CI** — symptom: lockfile changes in CI logs. Fix: `npm ci`, which fails when
  `package.json` and the lockfile disagree.
- **Comment-only version drift** — symptom: the `# v4.1.0` comment no longer matches the SHA. Fix:
  let the update bot rewrite both; never edit one by hand.
- **Library license vs. distribution** — the SBOM shows declared licenses; how you distribute
  (SaaS, binary, source) changes obligations. Escalate to your legal team; this skill is not legal advice.

## Related skills

- `devops-cicd` — pipeline structure and deployment (original skill).
- `security-practices` — application security and OWASP Top 10 (original skill).
- `threat-modeling-compliance` — threat models and compliance mapping.
- `release-versioning` — versioning, tagging and publishing your own artifacts.
- `reuse-and-compatibility` — deciding whether to take a dependency.

## Reference files

| File | Read it when |
|---|---|
| [references/lockfiles.md](references/lockfiles.md) | You need the lockfile and frozen-install command per ecosystem, or Dependabot config for actions |
| [assets/examples/project-pinned/.github/workflows/ci.yml](assets/examples/project-pinned/.github/workflows/ci.yml) | You want a hardened workflow to copy |
| [assets/examples/allowlist.txt](assets/examples/allowlist.txt) | You start a license allowlist file |

## Sources

- [GitHub Docs, Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use) — pin actions to a full-length commit SHA, verify the SHA is from the action's repository, tags only if you trust the creator, workflow lockfiles supersede SHA pinning, read-only default `GITHUB_TOKEN`, avoid `pull_request_target`.
- [CycloneDX, Open source licensing use case](https://cyclonedx.org/use-cases/open-source-licensing) — `components[].licenses[]` with `license.id`, `license.name` or `expression`.
- [SPDX specification 2.3.1, SPDX license expressions](https://spdx.github.io/spdx-spec/v2.3.1/SPDX-license-expressions/) — operator precedence (`+`, `WITH`, `AND`, `OR`), case-sensitive operators, case-insensitive license ids, parentheses.
- [SLSA v1.2, Build track basics](https://slsa.dev/spec/v1.2/build-track-basics) — Build L0–L3: provenance exists, hosted build platform, hardened builds.
- [The Cargo Book, FAQ](https://doc.rust-lang.org/cargo/faq.html) — `cargo new` tracks `Cargo.lock`; the lockfile gives deterministic builds but does not affect consumers of a library.
