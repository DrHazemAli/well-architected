---
name: reuse-and-compatibility
description: >-
  Makes a coding agent search for and reuse what already exists (functions, classes, components,
  dependencies, internal packages and skills) before writing anything new, extend existing
  abstractions instead of copying them, follow the codebase's conventions, and keep public APIs
  and behaviour backward compatible (add, don't change or remove; deprecate before removing).
  Ships a deterministic scanner that ranks existing symbols and skills for an intent, finds
  copy-pasted blocks, and flags overlapping libraries (two HTTP clients, date libraries, loggers,
  test frameworks, JSON serializers) across npm, PyPI, Go, NuGet, Composer and Maven manifests.
  Use when the user asks to add a feature, helper, utility or dependency, says "don't reinvent",
  "reuse", "DRY", "duplicate code", "copy-paste", "which library should I use", "is there already
  a function for", "backward compatible", "breaking change", "deprecate", or when you are about to
  write a new helper, install a package or change a public signature.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "reuse, reuse existing, DRY, duplication, duplicate, dependencies, compatibility, backward compatibility, semver, deprecation, conventions, code search"
---

# Reuse and Compatibility

Agents write new code fluently, which makes them prone to writing code that already exists: a
third money formatter, a second HTTP client, a fresh retry loop next to the one in `lib/`. Each
copy works on its own and drifts from the others; the codebase grows two ways of doing one thing
and every future change has to be made twice. Good reuse means you search first, reuse or extend
what is there, add a dependency only when nothing in the platform, the codebase or the existing
dependencies does the job, and change shared code in ways that keep every existing caller working.

## When to use

- Before writing a helper, utility, client, component, middleware, validator or formatter.
- Before installing or upgrading a package, or choosing "a library for X".
- When a change touches an exported function, class, endpoint, event, config key or CLI flag.
- Reviewing a diff for copy-paste, a second library for one job, or a silent breaking change.
- Authoring a skill, template or shared module, to check that one does not already exist.

## When not to use

- The request itself is unclear (what to build, why, for whom): use `requirements-clarification`
  first, then this skill.
- Designing versioning and evolution of an HTTP/gRPC API contract in depth: use `api-evolution`
  and `api-design`; this skill covers the code-level rules that apply everywhere.
- Release numbering, changelogs and tags: use `release-versioning`.
- Vetting a dependency's security, licence and provenance: use `software-supply-chain`.
- General code style and SOLID review: use `code-quality`; module boundaries: `modular-architecture`.

## Core principles

1. **Search before you write.** Look in this order: the language's standard library and the
   platform, the project's own code, its existing dependencies, the organisation's shared
   packages and skills, and only then a new dependency. Run the scanner and a text search; read
   the top candidates before deciding.
2. **One library per job.** A project has one HTTP client, one date library, one logger, one test
   framework, one JSON serializer. A second one doubles the configuration, the security surface
   and the ways to get it wrong. Use what `deps` reports under `[use]`.
3. **Extend, don't fork.** If existing code nearly fits, add a parameter with a default, an
   options object, a new function next to the old one, or a wrapper. Do not copy it and tweak the
   copy; copies drift and bugs get fixed in only one of them.
4. **Say everything once, but only the same thing.** Remove duplicated knowledge (the same rule,
   formula or mapping in two places). Code that only looks similar but changes for different
   reasons can stay separate; a common heuristic is to extract when the third copy appears.
5. **Follow the codebase's conventions.** Naming, folder layout, error handling, logging, config,
   dependency injection and test style come from the two or three nearest existing files, not from
   your preference or a framework's default. Consistency is a feature.
6. **Add, don't change or remove.** For anything other code or other teams depend on (exported
   symbols, endpoints, events, schemas, config keys, CLI flags), add new things beside old ones.
   A change to a function's signature is never fully backward compatible; add a new function.
7. **Deprecate, then remove in a major version.** Mark the old thing deprecated with a pointer to
   the new one, keep it working, release that as a minor version, and remove it only in the next
   major version. Under Semantic Versioning, any backward-incompatible change to the public API
   requires a major version bump.
8. **Behaviour is part of the contract.** Changing defaults, ordering, error types, rounding or
   timing can break callers even when every signature stays the same. Treat observable behaviour
   changes like signature changes.

## Workflow

1. **Name the intent in a few words** ("format money amount", "retry http call", "export
   invoices csv"), from the brief if there is one.
2. **Find candidates.**
   `python3 scripts/reuse_scan.py find "<intent>" --root . --fail-if-match 60` (add
   `--index skills/index.json` in a Well Architected checkout, or another skills index). Then a
   text search for the domain words: `git grep -n -i "money\|currency"`. Read every candidate
   that scores 60 or more.
3. **Decide with the decision guide**: reuse as is, extend, wrap, or write new. Writing new needs
   a one-line reason ("no existing code formats PDF").
4. **Before adding a package**, run `python3 scripts/reuse_scan.py deps --root . --add <package>`.
   If it FAILs, use the library already in that category. If the package is new to the project,
   also check the standard library first and hand the choice to `software-supply-chain`.
5. **Match conventions.** Open the two or three closest files to where the change goes; copy
   their structure, naming, error handling, logging and test layout.
6. **Keep contracts compatible.** List every exported symbol, endpoint, event, config key or flag
   you touch. Additive change: fine. Changed or removed: add the new thing beside the old one,
   deprecate the old one, and flag the major-version change. See
   [references/compatibility.md](references/compatibility.md).
7. **Check for new duplication.** `python3 scripts/reuse_scan.py dupes --root src --min-lines 6`.
   In an existing codebase, record today's count once and gate on it (`--max-dupes N`) so only new
   copies fail; lower N as you remove old ones.
8. **Report what you reused** in the PR or summary: "reused `formatMoney` from
   `src/lib/money.ts`; extended `createHttpClient` with an optional timeout".

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| An existing function does exactly the job | Call it | Zero new code, one place to fix |
| It nearly fits (one more option) | Add an optional parameter or options field with a default | Every existing call keeps working |
| It fits but its signature must change | Add a new function beside it; old one delegates to the new one | Signature changes are never fully compatible |
| Two copies exist and a third is coming | Extract one shared function, move callers to it | The third copy is where drift starts to cost |
| Code looks similar but changes for different reasons | Leave it separate | Coincidental similarity merged into one function couples unrelated changes |
| A library in the same category is already a dependency | Use it, even if you prefer another | One library per job; consistency beats preference |
| Nothing in stdlib, code or deps does it | Add one well-maintained dependency (`deps --add` passes) | Writing your own parser or crypto is riskier |
| A public API must change incompatibly | Deprecate in a minor release, remove in the next major | Callers get a release to migrate |
| A shared skill or module already covers the topic | Extend it rather than creating a near-duplicate | Two sources of guidance disagree over time |

## Examples

### Find what already exists before writing

```text
$ python3 scripts/reuse_scan.py find "format money" --root assets/examples/project-shop
RESULT: 4 candidate(s) for "format money" in 7 files
intent tokens: format, money
score  type   kind      name                              location
  100  code   function  formatMoney                       src/lib/money.ts:3
   50  code   function  format_currency                   scripts/report.py:5
   50  code   function  FormatAmount                      services/ledger/ledger.go:12
   50  code   function  parseMoney                        src/lib/money.ts:7
```

As a gate (exit 1 means: read the candidate and reuse it):

```text
$ python3 scripts/reuse_scan.py find "convert currency exchange rate" --root assets/examples/project-shop --fail-if-match 60
FAIL: reuse before writing: convertCurrency (jobs/ExchangeRates.java:12) scores 100 >= 60
intent tokens: convert, currency, exchang, rat
score  type   kind      name                              location
  100  code   method    convertCurrency                   jobs/ExchangeRates.java:12
   67  code   class     ExchangeRates                     jobs/ExchangeRates.java:5
   33  code   function  format_currency                   scripts/report.py:5
```

### Check a package before installing it

```text
$ python3 scripts/reuse_scan.py deps --root assets/examples/project-shop --add moment --add left-pad
FAIL: 1 overlap(s) in 1 project(s): date-time
note: --add left-pad is not in the equivalence table; check it by hand
project . (package.json): 5 direct dependencies
  [FAIL] date-time: 2 libraries for one job: dayjs (package.json:dependencies); moment (proposed --add)
  [use] http-client: axios (package.json:dependencies)
  [use] logging: pino (package.json:dependencies)
  [use] test-framework: vitest (package.json:devDependencies)
```

`assets/examples/project-overlap/` shows the same check across `package.json`,
`requirements.txt` + `pyproject.toml`, `go.mod`, a `.csproj`, `composer.json` and `pom.xml`.

### Find copy-paste

```text
$ python3 scripts/reuse_scan.py dupes --root assets/examples/project-dupes --ignore-identifiers
FAIL: 2 duplicated block(s) (limit 0), 17 normalised lines, 4 files, window 6 lines, identifiers ignored
billing/invoices.py:1-16  ==  billing/receipts.py:1-15  (10 lines)
web/cart.js:2-9  ==  web/checkout.js:2-9  (7 lines)
```

Without `--ignore-identifiers` only the exact copy (`invoices.py:6-12 == receipts.py:6-11`) is
reported; the renamed JavaScript copy needs the flag.

### Extend without breaking callers (TypeScript: options object with defaults)

```typescript
export interface FormatMoneyOptions {
  locale?: string;
  showCode?: boolean;
}

export function formatMoney(amountCents: number, currency: string, options: FormatMoneyOptions = {}): string {
  const { locale = "en-US", showCode = false } = options;
  const text = new Intl.NumberFormat(locale, { style: "currency", currency }).format(amountCents / 100);
  return showCode ? `${text} ${currency}` : text;
}

console.log(formatMoney(1999, "USD"));                                     // $19.99, as before
console.log(formatMoney(1999, "EUR", { locale: "de-DE", showCode: true })); // new capability
```

### Add a function instead of changing a signature (Go)

```go
// Report is the existing exported API; its signature never changes.
func Report(day string) (string, error) {
	return ReportContext(context.Background(), day)
}

// ReportContext is the addition; callers that need cancellation opt in.
func ReportContext(ctx context.Context, day string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return "report for " + day, nil
}
```

This is the pattern the Go team used for `database/sql`: `Query` stayed, `QueryContext` was added.

### Deprecate an old name, keep it working (Python)

```python
import warnings

def format_currency(amount_cents: int, currency: str) -> str:
    """The one money formatter. Reuse it instead of writing another."""
    return f"{amount_cents / 100:,.2f} {currency}"

def money_to_str(amount_cents: int, currency: str) -> str:
    """Old public name kept as a thin wrapper until the next major version."""
    warnings.warn("money_to_str is deprecated; use format_currency", DeprecationWarning, stacklevel=2)
    return format_currency(amount_cents, currency)
```

## Patterns and anti-patterns

```text
✅ Do: run `reuse_scan.py find` and a text search before writing any helper.
❌ Don't: write `formatPrice` in a codebase that already has `formatMoney`.

✅ Do: use the HTTP client, logger and date library the project already has (`deps` shows them).
❌ Don't: `npm install node-fetch` next to axios because you know its API better.

✅ Do: add an optional parameter / options field with a default, or a new function beside the old.
❌ Don't: change an exported signature or default and "fix the callers you can find".

✅ Do: extract one shared function when the third copy appears, and move every caller to it.
❌ Don't: copy a function and edit the copy; the next bug fix lands in only one of them.

✅ Do: deprecate with a pointer to the replacement, remove only in the next major version.
❌ Don't: delete or rename a public symbol in a minor or patch release.

✅ Do: copy the structure, naming, error handling and test style of the nearest files.
❌ Don't: introduce a new pattern (new DI style, new folder layout) inside an unrelated change.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `reuse-scan find` | `python3 scripts/reuse_scan.py find "INTENT" --root . [--index skills/index.json] [--fail-if-match 60] [--json]` | Which existing symbols (Python, TS/JS, Go, Java, C#, PHP) and skills share the intent's words, ranked by a documented overlap score | That a candidate does the same thing (read it); symbols are found by regex, so unusual declarations, other languages and code that uses different words for the same idea are missed |
| `reuse-scan dupes` | `python3 scripts/reuse_scan.py dupes --root DIR [--min-lines 6] [--max-dupes N] [--ignore-identifiers]` | Blocks of at least N normalised lines that appear twice (exact, or with renamed identifiers), by SHA-256 window hashing | Semantic duplicates written differently; whether a duplicate should be merged (coincidental similarity is fine); comment stripping is regex-based, so `//` or `#` inside strings can mislead |
| `reuse-scan deps` | `python3 scripts/reuse_scan.py deps --root . [--add PKG] [--allow CATEGORY] [--across]` | More than one library per category among direct dependencies, for the packages in the script's curated table, per project directory | Overlaps among packages not in the table, transitive dependencies, or that a single library is the right one |

Exit codes: 0 pass (or `RESULT:` for `find` without a gate), 1 a gate failed, 2 invalid input
(no root, malformed manifest, no manifests for `deps`, bad option). The scanner reads files as
text only; it never imports, builds or runs the project. Compatibility of a public API still
needs the project's own contract tests or an API diff tool.

## Checklist

- [ ] I ran `reuse_scan.py find` (and a text search) for the intent and read every candidate >= 60.
- [ ] New code has a one-line reason why the existing candidates do not fit.
- [ ] `reuse_scan.py deps --add <pkg>` passed for every package I added; no category has two libraries.
- [ ] I extended existing abstractions (optional parameter, options object, new function, wrapper) instead of copying.
- [ ] `reuse_scan.py dupes` shows no new duplicated block (count at or below the recorded baseline).
- [ ] Every changed public symbol, endpoint, event, config key or flag is additive, or deprecated with a major-version plan.
- [ ] New code follows the naming, layout, error-handling, logging and test style of its neighbours.

## Sharp edges

- **Same idea, different words** — symptom: `find` reports nothing, but `calcVat` already exists
  for "compute sales tax". Cause: token overlap needs shared words. Fix: search synonyms
  (tax/vat, price/amount, user/account) and grep the domain nouns.
- **Wrong abstraction** — symptom: a shared function with flags like `isInvoice`, `isReceipt`,
  `skipTax`. Cause: merging code that only looked alike. Fix: split it back; extract only what
  changes for the same reason.
- **Hidden breaking change** — symptom: callers break after a "compatible" release. Cause: changed
  default, error type, ordering or rounding; or a new parameter in Go that breaks function values.
  Fix: treat behaviour as contract; add new functions or options instead.
- **Second library by transitive habit** — symptom: `node-fetch` appears next to axios after one
  snippet was pasted from the web. Fix: run `deps --add` before installing; use the `[use]` line.
- **Baseline-free duplicate gate** — symptom: `dupes` fails on day one with 200 old copies and
  gets switched off. Fix: gate on the current count (`--max-dupes N`) and ratchet it down.
- **Legitimate overlaps** — symptom: FAIL during a migration (jest to vitest, JUnit 4 to 5).
  Fix: `--allow CATEGORY` with a dated removal task, not a permanent exception.

## Related skills

- `requirements-clarification` — know what you are building before you search for it.
- `code-quality` — clean code and review practice around the reused code.
- `api-evolution` — versioning and evolving API contracts in depth.
- `release-versioning` — SemVer releases, changelogs and deprecation notices.
- `software-supply-chain` — vetting the one new dependency you do add.
- `modular-architecture` — where shared code should live so it can be reused.
- `dependency-injection` — extending behaviour through existing seams instead of copies.

## Reference files

| File | Read it when |
|---|---|
| [references/compatibility.md](references/compatibility.md) | You change anything public: what counts as breaking per language, the deprecation sequence, and search commands per ecosystem |
| [assets/examples/project-overlap/web/package.json](assets/examples/project-overlap/web/package.json) | You want to see what `deps` flags |
| [assets/examples/skills-index.json](assets/examples/skills-index.json) | You build an index for `find --index` outside this repository |

## Sources

- [Martin Fowler, Avoiding Repetition (IEEE Software)](https://martinfowler.com/ieeeSoftware/repetition.pdf) — say anything in your program only once; isolate what is common from what varies; the hard part is spotting duplication; sometimes duplication is just a coincidence.
- [Martin Fowler, Beck Design Rules](https://www.martinfowler.com/bliki/BeckDesignRules.html) — "no duplication" as one of the four rules of simple design (DRY, Once and Only Once); eliminating duplication drives out good designs.
- [Semantic Versioning 2.0.0](https://semver.org/) — software must declare a public API; backward-incompatible changes to it require a major version; deprecations ship in a minor release.
- [Go Blog, Keeping Your Modules Compatible](https://go.dev/blog/module-compatibility) — add, don't change or remove; add a new function instead of changing a signature (`Query` and `QueryContext`); no change to a function's signature is fully backward compatible; option structs for future arguments.
