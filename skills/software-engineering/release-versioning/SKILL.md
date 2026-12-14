---
name: release-versioning
description: >-
  Designs and reviews how software is versioned and released: Semantic Versioning 2.0.0
  (major, minor, patch, pre-release and build metadata, 0.y.z), Conventional Commits as the input
  to version bumps, changelogs in the Keep a Changelog format, release branches and tags,
  and deprecation policy, with a deterministic tool that computes the next version from a commit
  log, validates versions with the official semver.org regex, and fails a proposed version that is
  lower than the commits require. Use when the user asks what the next version should be, writes
  a changelog or release notes, sets up semantic-release-style automation, tags a release, marks
  an API deprecated, or asks whether a change is breaking.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "semver, semantic versioning, conventional commits, changelog, keep a changelog, release, versioning, deprecation, release branches, tags"
---

# Release Versioning

A version number is a promise to the people who depend on you. With Semantic Versioning, a
patch says "only fixes", a minor says "new things, nothing broken", and a major says "read the
notes before upgrading". Good release practice makes that promise mechanical: commit messages
record the kind of each change, a tool derives the smallest correct bump from them, a changelog
written for humans explains it, deprecations give users at least one minor release of warning,
and CI refuses a version that understates the change.

## When to use

- Deciding the next version of a library, service API, CLI or SDK.
- Adopting Conventional Commits or automating version bumps and release notes.
- Writing a changelog or release notes, or tagging a release.
- Deprecating or removing a public API, flag, field or endpoint.
- Planning release branches and patch releases for older majors.

## When not to use

- Evolving an HTTP or event API without breaking consumers (additive change, tolerant readers,
  versioned endpoints): use `api-evolution` and `api-design`.
- Shipping a release safely to production (canary, blue/green, rollback): use
  `zero-downtime-deployment`.
- Pipeline mechanics for building and publishing artifacts: use `devops-cicd`.
- Signing, SBOMs and provenance of release artifacts: use `software-supply-chain`.
- Branching workflow and commit hygiene in general: use `git-workflows`.

## Core principles

1. **Define the public API first.** SemVer only means something against a declared public API:
   functions, types, endpoints, CLI flags, config keys, wire formats. Everything else is internal.
2. **Bump by the most severe change.** Backward-incompatible change → major; new backward-compatible
   functionality, or deprecating functionality → minor; backward-compatible bug fixes only →
   patch (SemVer items 6–8).
3. **0.y.z is initial development.** Anything may change at any time and the API is not stable.
   The SemVer FAQ suggests starting at 0.1.0 and incrementing the minor version per release, and
   says software used in production should probably already be 1.0.0.
4. **Commits carry the intent.** Conventional Commits: `feat` → minor, `fix` → patch, a `!` before
   the colon or a `BREAKING CHANGE:` footer → major, regardless of type. Other types (docs, chore,
   refactor) have no implicit effect on the version.
5. **Deprecate before removing.** Per the SemVer FAQ: document the deprecation, ship it in a minor
   release, and keep at least one minor release with the deprecation before removing it in a major.
6. **Changelogs are for humans.** Keep a Changelog: latest version first, one entry per version
   with an ISO 8601 date, changes grouped as Added, Changed, Deprecated, Removed, Fixed, Security,
   and an `Unreleased` section at the top.
7. **Versions are immutable.** Once published, a version's contents never change; a bad release is
   fixed by a new version (and marked yanked in the changelog), never by re-tagging.

## Workflow

1. **Write down the public API** and what counts as breaking for it (removed or renamed members,
   changed defaults, stricter validation, changed wire formats, raised minimum runtime).
2. **Use Conventional Commits** for every commit or squash-merge title on the main branch; a
   commit-message lint in CI keeps them consistent.
3. **Compute the bump** from the commits since the last tag:
   `git log v1.4.2..HEAD > commits.txt` then
   `python3 scripts/semver_bump.py --current 1.4.2 --log commits.txt` (or
   `wa check run release-versioning semver-bump -- --current 1.4.2 --log commits.txt`).
4. **Gate the proposed version** in CI: `--check-version 1.5.0` fails if the commits require more,
   warns if the bump is larger than needed. Add `--strict` to fail on non-conventional headers.
5. **Update the changelog**: move `Unreleased` entries under the new version and date; list every
   breaking change with its migration step and every deprecation with its planned removal version.
6. **Tag and publish** the exact commit that CI built (`v1.5.0`), and never move a published tag.
7. **Maintain release branches** only for majors you still support (`release/1.x`): fix on main
   first, cherry-pick to the branch, release a patch from the branch.
8. **Remove deprecated APIs** only in a major release, after at least one minor release that
   carried the deprecation warning.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| A change removes or renames a public member | Major, with a `BREAKING CHANGE:` footer naming the migration | Incompatible change to the public API |
| A change adds an optional parameter or endpoint | Minor (`feat`) | Backward-compatible functionality |
| A public API is marked deprecated | Minor, with the removal version in the message | SemVer requires a minor bump when functionality is deprecated |
| A bug fix changes behaviour callers rely on | Treat as breaking (major) or keep the old behaviour behind a flag | Users experience it as a break |
| The project is still exploring its API | 0.y.z with minor bumps per release | Item 4: anything may change; decide on 1.0.0 deliberately |
| You need a release candidate | Pre-release `2.0.0-rc.1` | Pre-releases sort below the release and signal instability |
| Build provenance must be visible | Build metadata `1.5.0+build.341` | Ignored for precedence; does not create a new version |
| Several majors are supported | A release branch per supported major, fixes cherry-picked from main | Patch releases without unreleased features |

## Examples

### Computing and gating the next version

```text
$ python3 scripts/semver_bump.py --current 1.4.2 --log assets/examples/log-minor.txt
RESULT: 1.4.2 -> 1.5.0 (minor)
3 commits: 0 breaking, 1 feat, 1 fix, 1 other; 0 fail, 0 warn

$ python3 scripts/semver_bump.py --current 1.4.2 --log assets/examples/log-breaking-footer.txt --check-version 1.5.0
FAIL: 1.5.0 against required 2.0.0 (major from 1.4.2)
3 commits: 1 breaking, 0 feat, 1 fix, 1 other; 1 fail, 1 warn
breaking: refactor(api): rename customer fields
[FAIL] check-version: 1.5.0 is lower than the required 2.0.0 (major bump)
[WARN] non-conventional: not a Conventional Commits header: 'Update README'

$ python3 scripts/semver_bump.py --current 0.9.3 --log assets/examples/log-bang.txt
RESULT: 0.9.3 -> 0.10.0 (minor)
2 commits: 1 breaking, 0 feat, 0 fix, 1 other; 0 fail, 0 warn
note: major version 0 (initial development): breaking changes bump the minor version; release 1.0.0 deliberately
breaking: feat(auth)!: require tokens issued after 2026-01-01
```

The breaking change in the second log is a `refactor` with a `BREAKING CHANGE:` footer: the type
does not matter, the footer does.

### Commit messages that drive the bump

```text
feat(orders): add order export endpoint            -> minor

fix: handle empty cart in checkout                  -> patch

Refs: #482

refactor(api): rename customer fields               -> major (footer)

BREAKING CHANGE: `first_name` and `last_name` are removed from GET /customers/{id}.

feat(auth)!: require tokens issued after 2026-01-01  -> major ("!")
```

### Changelog entry (Keep a Changelog)

```markdown
## [Unreleased]

## [2.0.0] - 2026-03-12
### Removed
- `first_name` and `last_name` on GET /customers/{id}; use `given_name` and `family_name`
  (deprecated since 1.5.0).
### Fixed
- Unknown customers return 404 instead of 500.

## [1.5.0] - 2026-03-09
### Added
- Order export endpoint (CSV).
### Deprecated
- `export_orders_csv()`; use `export_orders(fmt="csv")`. Removal planned for 2.0.0.
```

### Deprecating in code (Python and Java)

```python
import warnings


def export_orders(fmt: str = "csv") -> str:
    return f"orders.{fmt}"


def export_orders_csv() -> str:
    """Deprecated since 1.5.0; removed in 2.0.0. Use export_orders(fmt="csv")."""
    warnings.warn(
        "export_orders_csv() is deprecated since 1.5.0 and will be removed in 2.0.0; "
        "use export_orders(fmt='csv')",
        DeprecationWarning,
        stacklevel=2,
    )
    return export_orders("csv")
```

```java
/** @deprecated since 1.5.0, removed in 2.0.0; use {@link #exportOrders(String)}. */
@Deprecated(since = "1.5.0", forRemoval = true)
public static String exportOrdersCsv() {
    return exportOrders("csv");
}
```

In C#, `[Obsolete("Use ExportOrders(\"csv\"); removed in 2.0.0")]` plays the same role. Name the
replacement and the removal version in every deprecation message.

## Patterns and anti-patterns

```text
✅ Do: feat(api)!: drop XML responses   (or a BREAKING CHANGE: footer) for any incompatible change.
❌ Don't: fix: small cleanup   for a commit that removes a public parameter; the tool cannot see intent.

✅ Do: deprecate in 1.5.0, remove in 2.0.0, with both steps in the changelog.
❌ Don't: remove a public function in 1.6.0 because "nobody uses it".

✅ Do: 2.0.0-rc.1, rc.2 ... then 2.0.0 from the same branch.
❌ Don't: re-tag 2.0.0 after publishing it; consumers may already have the first build cached.

✅ Do: write the changelog for users: what changed, why it matters, how to migrate.
❌ Don't: paste the raw git log as the changelog.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `semver-bump` | `python3 scripts/semver_bump.py --current X.Y.Z --log FILE [--check-version V] [--strict] [--json]` | The smallest bump the Conventional Commits in the log require (major, minor, patch or none, with the 0.y.z rule); that a proposed version is not lower than that, using SemVer precedence; which commit headers are not conventional | That commit types are honest (a breaking change typed `fix` is counted as a patch); that the log covers exactly the commits since the last release; API compatibility itself (use an API diff tool for that) |
| `semver-bump --validate` | `python3 scripts/semver_bump.py --validate V [--json]` | The string matches the semver.org suggested regular expression for SemVer 2.0.0 | Anything about the release behind it |

Exit codes: 0 pass (or a RESULT without a gate), 1 a FAIL, 2 invalid input. Pair the tool with an
API compatibility checker for your ecosystem so a mislabelled commit cannot slip through.

## Checklist

- [ ] The public API and what counts as breaking for it are documented.
- [ ] Main-branch commits (or squash titles) follow Conventional Commits; CI lints them.
- [ ] CI runs `semver_bump.py --check-version <proposed>` and blocks a lower version.
- [ ] The changelog has an `Unreleased` section and one dated entry per version, latest first.
- [ ] Every deprecation names its replacement and removal version and ships in a minor release.
- [ ] Removals happen only in a major release after at least one minor release with the deprecation.
- [ ] Published tags and versions are never moved or overwritten; bad releases are yanked and superseded.

## Sharp edges

- **Mislabelled commits** — symptom: a breaking change ships as a patch. Cause: the bump trusts
  commit types. Fix: review commit titles at merge time and run an API diff in CI.
- **Squash merges lose footers** — symptom: a `BREAKING CHANGE:` footer in a branch commit
  disappears. Cause: depending on repository settings, the squash commit message is built from the
  pull-request title and description rather than the branch commits. Fix: put `!` in the title,
  or the footer in the squash message, and check the merged message.
- **Leading `v`** — symptom: tools reject `v1.4.2`. Cause: `v1.4.2` is a tag name, not a semantic
  version. Fix: tag `v1.4.2`, version `1.4.2`.
- **Pre-release ordering** — symptom: `1.0.0-beta.11` sorts before `1.0.0-beta.2` in a naive
  sort. Cause: string comparison. Fix: compare numeric identifiers numerically (SemVer item 11).
- **Behaviour changes hidden as fixes** — symptom: users break on a patch. Cause: a fix changed
  documented or widely relied-on behaviour. Fix: treat it as breaking or put it behind an option.

## Related skills

- `api-evolution` — keeping APIs compatible so majors stay rare.
- `devops-cicd` — running the gate and publishing artifacts.
- `software-supply-chain` — signing and provenance for released artifacts.
- `zero-downtime-deployment` — getting a release into production safely.
- `git-workflows` — branching, tagging and commit conventions.
- `software-lifecycle` — the release gate, rollback evidence and retirement path.

## Reference files

| File | Read it when |
|---|---|
| [assets/examples/log-breaking-footer.txt](assets/examples/log-breaking-footer.txt) | You want to see the commit log format the tool reads |

## Sources

- [Semantic Versioning 2.0.0](https://semver.org/) — items 4 and 6–11 (0.y.z, patch, minor, major, pre-release, build metadata, precedence), the FAQ on 0.y.z, 1.0.0 and deprecation, and the suggested regular expression used verbatim by `semver_bump.py`.
- [Conventional Commits 1.0.0, specification source](https://raw.githubusercontent.com/conventional-commits/conventionalcommits.org/refs/heads/master/content/v1.0.0/index.md) — header format, `!`, `BREAKING CHANGE` and `BREAKING-CHANGE` footers in upper case, case-insensitive types, and the mapping of fix, feat and breaking changes to PATCH, MINOR and MAJOR.
- [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) — guiding principles, the six change types, the `Unreleased` section, ISO 8601 dates and `[YANKED]` releases.
