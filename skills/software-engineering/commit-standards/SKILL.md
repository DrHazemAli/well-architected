---
name: commit-standards
description: >-
  Defines and enforces repository commit standards with Conventional Commits 1.0.0: atomic commits,
  type(scope)!: description headers, why-focused bodies, breaking-change and reference footers,
  revert/merge/fixup forms, and a deterministic commit_lint.py that a Husky commit-msg hook can run.
  Use when the user sets up commit rules, reviews a commit message or history, asks about
  Conventional Commits, breaking changes, trailers or commit hooks, or needs a hook/CI gate for
  commit messages.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "commit standards, conventional commits, commit message, atomic commits, breaking change, trailers, commit-msg, git history, semantic versioning"
---

# Commit Standards

A commit is a reviewable unit of intent: one logical change, a subject that says what changed, and a
body that says why. Conventional Commits gives that intent a machine-readable header. The format is
small, but it is not a substitute for judgment: a perfectly formatted commit can still be a bad
change, and a kitchen-sink commit can still have a valid subject.

This skill defines the repository standard, and ships a deterministic linter that a
`commit-msg` hook can run before Git accepts the message.

## When to use

- Setting a commit-message convention for a repository or a team.
- Reviewing a commit message, a commit series or a pull request's history.
- A release tool needs to derive SemVer from commits.
- Adding a `commit-msg` hook or a CI gate for commit messages.
- A breaking change needs to be visible in the subject and the footer.
- A revert, merge, fixup or squash needs an explicit form.
- A history is full of "fix", "update" and "wip" commits and needs a standard.

## When not to use

- Choosing a branching model or merge strategy: use `git-workflows`.
- Computing versions and writing changelogs: use `release-versioning`.
- Configuring the hook runner itself: use `husky`.
- Signing, provenance and supply-chain attestations: use `software-supply-chain`.
- Reviewing code quality rather than commit intent: use `code-quality`.
- Deciding what a release needs: use `software-lifecycle`.

## Core principles

1. **One logical change per commit.** If the subject needs "and", split the commit. A commit that
   changes a feature and reformats a module is two commits.
2. **The header is a contract.** Use `type(scope)!: description`. The type is a closed set; the
   scope is the module or area; `!` marks a breaking change; the description is imperative.
3. **The subject says what, the body says why.** The subject is a short summary; the body explains
   the problem, the decision, the trade-off and anything a reviewer cannot infer from the diff.
4. **Breaking changes are explicit twice.** Put `!` in the header and a `BREAKING CHANGE:` footer
   that states what breaks and how to migrate. One or the other is too easy to miss.
5. **Footers carry references and trailers.** Use `Refs:`, `Closes:`, `Co-authored-by:` and
   `Signed-off-by:` as footers, not as prose in the subject.
6. **Reverts and merges have forms.** A revert names the commit it reverts; a merge starts with
   `Merge`; `fixup!` and `squash!` are local-only markers.
7. **The hook checks shape, not truth.** A linter can reject `feature: add`; it cannot know whether
   the change is correct, atomic or safe.
8. **History is part of the lifecycle.** A release, an incident and a postmortem all read the
   history. Traceability starts at the commit.

## Workflow

1. **Stage one intent.** Review `git diff --cached`; if it contains unrelated changes, split it.
2. **Choose the type.** Use the smallest type that describes the intent, not the file extension.
3. **Choose the scope.** Use the module, package or area; keep the scope vocabulary small.
4. **Write the subject.** Imperative, lowercase by convention, no trailing period, 72 characters
   or less as repository policy.
5. **Write the body.** Start after a blank line; explain why, not a line-by-line replay of the diff.
6. **Add footers.** Breaking change, issue references, co-authors and sign-off go at the end.
7. **Run the linter.** Fix the shape before committing; do not rely on a reviewer to catch it.
8. **Review the result.** Read `git log -1 --stat`; the commit should tell the story on its own.

## Decision guide

| Change | Type | Example |
|---|---|---|
| New capability | `feat` | `feat(api): add cursor pagination` |
| Bug fix | `fix` | `fix(cart): reject negative quantity` |
| Documentation only | `docs` | `docs(readme): clarify install` |
| Formatting, no behaviour | `style` | `style: format go files` |
| Refactor, no behaviour change | `refactor` | `refactor(orders): extract pricing` |
| Performance improvement | `perf` | `perf(query): add covering index` |
| Tests only | `test` | `test(cart): cover empty cart` |
| Build system or dependencies | `build` | `build: bump node to 22` |
| CI configuration | `ci` | `ci: run checks on pull requests` |
| Maintenance with no product effect | `chore` | `chore: update editor config` |
| Revert a previous commit | `revert` | `revert: feat(api): add pagination` |
| Breaking change | any type with `!` | `feat(api)!: remove v1 endpoints` |
| Merge commit | `Merge` exception | `Merge branch 'main' into feature` |
| Local fixup | `fixup!` exception | `fixup! feat(api): add pagination` |

## Examples

Python: parse the header and reject an unknown type.

```python
import re

TYPES = {"feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"}
PATTERN = re.compile(r"^(?P<type>[a-z]+)(?:\((?P<scope>[^)]+)\))?(?P<breaking>!)?: (?P<desc>.+)$")

def parse(header: str) -> dict[str, str]:
    match = PATTERN.match(header)
    if not match or match.group("type") not in TYPES:
        raise ValueError("invalid commit header")
    return match.groupdict()

assert parse("feat(api): add cursor pagination")["scope"] == "api"
print("python commit standard ok")
```

TypeScript: the type is a closed union, not a free string.

```ts
const types = new Set(["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"]);

function parse(header: string): { type: string; scope?: string; breaking: boolean } {
  const match = /^([a-z]+)(?:\(([^)]+)\))?(!)?: (.+)$/.exec(header);
  if (!match || !types.has(match[1])) throw new Error("invalid commit header");
  return { type: match[1], scope: match[2], breaking: Boolean(match[3]) };
}

if (parse("fix(cart): handle empty cart").type !== "fix") throw new Error("bad");
console.log("typescript commit standard ok");
```

Go: split the header and validate the type.

```go
package main

import (
	"fmt"
	"regexp"
)

var header = regexp.MustCompile(`^([a-z]+)(?:\(([^)]+)\))?(!)?: (.+)$`)
var types = map[string]bool{"feat": true, "fix": true, "docs": true, "test": true, "chore": true}

func main() {
	match := header.FindStringSubmatch("docs(readme): clarify install")
	if match == nil || !types[match[1]] {
		panic("invalid commit header")
	}
	fmt.Println("go commit standard ok")
}
```

Rust: parse the type, optional scope and breaking marker.

```rust
fn parse(header: &str) -> Option<(&str, &str, bool)> {
    let (prefix, description) = header.split_once(": ")?;
    if description.is_empty() { return None; }
    let breaking = prefix.ends_with('!');
    let prefix = prefix.trim_end_matches('!');
    let (kind, scope) = match prefix.split_once('(') {
        Some((kind, scope)) => (kind, scope.trim_end_matches(')')),
        None => (prefix, ""),
    };
    Some((kind, scope, breaking))
}

fn main() {
    let (kind, scope, breaking) = parse("test(cart): cover empty cart").unwrap();
    assert_eq!((kind, scope, breaking), ("test", "cart", false));
    println!("rust commit standard ok");
}
```

## Patterns and anti-patterns

```text
✅ Do: make the subject a specific, imperative change.
  feat(api): add cursor pagination
❌ Don't: describe the work vaguely or in the past tense.
  added pagination stuff

✅ Do: use the body to explain the problem and the decision.
  fix(cart): reject negative quantity

  The cart accepted negative quantities and reduced the total.
  Reject at the command boundary and keep the store check as a backstop.
❌ Don't: replay the diff line by line; the reviewer can read the diff.
  changed cart.py, added a check, updated tests

✅ Do: mark a breaking change in the header and the footer.
  feat(api)!: remove v1 endpoints

  BREAKING CHANGE: v1 endpoints return 410; migrate to /v2.
❌ Don't: bury a breaking change in the body.
  feat(api): update endpoints

✅ Do: keep one intent per commit.
  fix(cart): reject negative quantity
❌ Don't: combine a feature, a refactor and a dependency bump.
  feat: add checkout and refactor cart and bump deps

✅ Do: use the revert form and name the original commit.
  revert: feat(api): add pagination

  This reverts commit 1a2b3c4.
❌ Don't: push a hand-written "undo" commit.
  undo last commit
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Valid commit | `python3 scripts/commit_lint.py assets/examples/valid.txt` | A Conventional Commit header and body pass | That the change is correct |
| Invalid type | `python3 scripts/commit_lint.py assets/examples/invalid-type.txt` | An unknown type fails | That the type is the best choice |
| Too long | `python3 scripts/commit_lint.py assets/examples/too-long.txt` | A subject over the policy limit fails | That a shorter subject is meaningful |
| Missing description | `python3 scripts/commit_lint.py assets/examples/missing-description.txt` | An empty description fails | That the body explains why |
| Revert | `python3 scripts/commit_lint.py assets/examples/revert.txt` | The revert form is accepted | That the revert is correct |
| Merge | `python3 scripts/commit_lint.py assets/examples/merge.txt` | The merge exception is accepted | That the merge is desirable |
| Invalid file | `python3 scripts/commit_lint.py assets/examples/missing.txt` | A missing message file is invalid input | That the hook is installed |

## Checklist

- [ ] One logical change per commit.
- [ ] The header matches `type(scope)!: description`.
- [ ] The type is from the closed set.
- [ ] The scope uses the repository's module vocabulary.
- [ ] The subject is imperative, specific and within the policy length.
- [ ] The body explains why, after a blank line.
- [ ] Breaking changes use `!` and a `BREAKING CHANGE:` footer.
- [ ] References, co-authors and sign-off are footers.
- [ ] Reverts name the commit they revert.
- [ ] The commit-msg hook or CI gate runs on every commit.

## Sharp edges

- **The linter cannot judge intent.** A valid header on a bad change still passes.
- **The 72-character limit is policy, not the specification.** Conventional Commits defines the
  shape; the repository chooses the length.
- **Scope names drift.** Publish the scope list or reviewers will invent synonyms.
- **Breaking changes need both signals.** `!` is easy to miss in a log; the footer carries the
  migration note.
- **Merge and fixup exceptions are deliberate.** Do not use them to avoid writing a real subject.
- **`--no-verify` bypasses local hooks.** CI must run the same lint if the rule matters.
- **Conventional Commits is not SemVer.** A parser and release tool derive the version; the commit
  type alone does not change it.

## Related skills

- `husky` — installing and running the `commit-msg` hook.
- `git-workflows` — branching, merging and pull-request flow.
- `release-versioning` — SemVer, changelogs and release tags.
- `software-supply-chain` — signing, provenance and attestations.
- `software-lifecycle` — the release gate and traceability.
- `code-quality` — reviewing the change itself.
- `documentation` — commit conventions in contributor docs.

## Reference files

| File | Read it when |
|---|---|
| [references/conventional-commits.md](references/conventional-commits.md) | You need the full type table, header grammar, footer rules and policy choices |

## Sources

- [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) — the header grammar, types, `!` and `BREAKING CHANGE` footer, and the relationship to SemVer.
- [Git: git-commit documentation](https://git-scm.com/docs/git-commit) — commit message structure and the `-m`/`-F` forms.
- [Chris Beams: How to Write a Git Commit Message](https://cbea.ms/git-commit/) — the seven rules, imperative subject, body wrapping and why.
- [Git: git-interpret-trailers](https://git-scm.com/docs/git-interpret-trailers) — trailers such as `Co-authored-by` and `Signed-off-by`.
- [Husky: get started](https://typicode.github.io/husky/get-started.html) — the `commit-msg` hook context this standard runs in.
