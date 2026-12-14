# Conventional Commits: grammar, types, footers and policy

Conventional Commits 1.0.0 defines a small machine-readable structure on top of a normal Git
commit message. The specification fixes the grammar and the meaning of `!` and
`BREAKING CHANGE`; the repository chooses the type list, scope vocabulary, subject length and
review policy.

## Header grammar

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

- `type` is a noun such as `feat` or `fix`.
- `scope` is optional and is wrapped in parentheses: `feat(api): ...`.
- `!` before the colon marks a breaking change: `feat(api)!: ...`.
- `description` is a short summary of the change.
- A body, when present, is separated from the header by one blank line.
- Footers are separated from the body by one blank line.

## Types used here

| Type | Use |
|---|---|
| `feat` | A new capability |
| `fix` | A bug fix |
| `docs` | Documentation only |
| `style` | Formatting or whitespace, no behaviour change |
| `refactor` | Code change that neither fixes a bug nor adds a feature |
| `perf` | Performance improvement |
| `test` | Adding or fixing tests |
| `build` | Build system or dependency change |
| `ci` | CI configuration or scripts |
| `chore` | Maintenance with no product effect |
| `revert` | Reverting an earlier commit |

The type list is a repository policy. The specification allows other types; this repository keeps
the list closed so release tooling and reviewers see a consistent vocabulary.

## Breaking changes

A breaking change has two signals:

```text
feat(api)!: remove the v1 order endpoints

BREAKING CHANGE: v1 endpoints return 410 Gone. Migrate to /v2/orders.
```

- `!` makes the break visible in a one-line log.
- The `BREAKING CHANGE:` footer states what breaks and what to do.
- The footer token is uppercase by specification. `BREAKING-CHANGE` is also accepted by the
  specification as a synonym, but this repository uses `BREAKING CHANGE:` for readability.

## Footers and trailers

Footers follow the Git trailer convention: a token, a separator and a value.

```text
Refs: #412
Closes: #418
Co-authored-by: A. Reviewer <reviewer@example.com>
Signed-off-by: A. Developer <developer@example.com>
```

- `Refs:` links related work that is not closed by this commit.
- `Closes:` closes an issue when the commit lands.
- `Co-authored-by:` credits another author.
- `Signed-off-by:` records the Developer Certificate of Origin sign-off.
- Keep footers out of the subject. A subject full of issue numbers is hard to scan.

## Reverts, merges and local markers

| Form | Use |
|---|---|
| `revert: feat(api): add pagination` | Revert a previous commit; body names the reverted hash |
| `Merge branch 'main' into feature` | Git-generated merge commit; accepted as an exception |
| `Revert "feat(api): add pagination"` | Git-generated revert header; accepted as an exception |
| `fixup! feat(api): add pagination` | Local autosquash marker; not for shared history |
| `squash! feat(api): add pagination` | Local autosquash marker; not for shared history |

The linter accepts the exception forms so it does not block Git's own commits. It does not judge
whether a merge or a fixup belongs in the final history.

## Subject policy

The specification does not mandate a maximum length or imperative mood. This repository adds:

- 72 characters or fewer for the header.
- Imperative, specific description: "add", "remove", "reject", not "added" or "changes".
- No trailing period.
- Lowercase by convention, except proper nouns and acronyms.
- One logical change per commit.

These are policy choices. Change them in one place (the linter and this document) if the repository
decides differently.

## What the linter cannot check

- Whether the commit is one logical change.
- Whether the body explains the real reason.
- Whether a breaking change is safe.
- Whether the type is the best description of the intent.
- Whether the scope vocabulary is meaningful.
- Whether the commit was reviewed or signed.

Those need review and, where it matters, CI policy.

## Sources

- [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)
- [Git: git-commit documentation](https://git-scm.com/docs/git-commit)
- [Git: git-interpret-trailers](https://git-scm.com/docs/git-interpret-trailers)
- [Chris Beams: How to Write a Git Commit Message](https://cbea.ms/git-commit/)
