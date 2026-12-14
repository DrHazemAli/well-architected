# Compatibility and reuse reference

Read this when a change touches anything other code depends on, or when you need the exact
search commands for an ecosystem.

## What counts as a breaking change

A change is breaking when an existing, correct caller, implementer or consumer stops compiling,
stops working, or silently behaves differently. Check each item for every public symbol, HTTP or
gRPC operation, event or message, database column read by others, config key and CLI flag you
touch.

| Change | Breaking? | Compatible alternative |
|---|---|---|
| Remove or rename an exported function, type, field, endpoint, flag or config key | Yes | Add the new name; keep the old one as a deprecated alias |
| Add a required parameter, or change parameter types or order | Yes | Add a new function or overload; the old one delegates to it |
| Add an optional parameter with a default (Python, TypeScript, C#, PHP) | Source-compatible for most callers, but in C# it breaks already-compiled callers, and in PHP it breaks subclasses that override the method | Prefer an options object, a keyword-only argument or a new overload |
| Add a parameter in Go (even variadic) | Yes: existing calls compile, but assignments to a function type such as `func(string)` break | Add a new function (`QueryContext` beside `Query`) or an options struct |
| Add a method to an interface others implement | Yes: existing implementations no longer satisfy it | Define a new interface, or (Java 8+, C# 8+) add it with a default implementation |
| Change a return type, or the type of a serialized field | Yes | Add a new field or function; deprecate the old |
| Make an optional input required, or reject input that used to be accepted | Yes | Validate the new rule only on a new version or a new field |
| Add a new value to an enum or a field to a response | Can break strict consumers | Document that consumers must ignore unknown fields and values |
| Change a default, rounding, ordering, time zone or error type/code | Yes, silently | Keep the old default; make the new behaviour opt-in |
| Change performance by an order of magnitude | Can break callers with timeouts | Measure before and after; announce |

Under Semantic Versioning: backward-compatible bug fixes are PATCH, backward-compatible additions
and deprecations are MINOR, anything backward-incompatible in the public API is MAJOR. The public
API must be declared (documented exports, an OpenAPI file, a schema) so that "public" is not a
matter of opinion.

## The deprecation sequence

1. Add the replacement beside the old thing; the old one delegates to the new one, so there is
   one implementation.
2. Mark the old one deprecated, with the replacement named in the message:
   - Python: `warnings.warn("old is deprecated; use new", DeprecationWarning, stacklevel=2)`
   - TypeScript/JavaScript: a `/** @deprecated Use newName instead. */` JSDoc tag
   - Java: `@Deprecated` (with `@deprecated` in the Javadoc)
   - C#: `[Obsolete("Use NewName instead.")]`
   - Go: a paragraph in the doc comment that starts with `Deprecated: `
   - PHP: an `@deprecated` docblock tag, and `trigger_error("...", E_USER_DEPRECATED)` at runtime
3. Release it as a minor version and say so in the changelog.
4. Move internal callers to the replacement (`reuse_scan.py find` and `git grep` find them).
5. Remove the old one only in the next major version.

## Reuse search recipes

Search the code for the domain words and their synonyms, not only the name you would choose:

```text
git grep -n -i -E "money|currency|amount|price"        # domain words and synonyms
python3 scripts/reuse_scan.py find "format money" --root . --fail-if-match 60
python3 scripts/reuse_scan.py find "format money" --index skills/index.json   # skills too
```

Find out whether a library is already present, and why:

| Ecosystem | Command |
|---|---|
| npm | `npm ls <package>` or `npm explain <package>` |
| Python (pip) | `pip show <package>` (its `Required-by` line) |
| Go | `go mod why -m <module>` and `go list -m all` |
| Maven | `mvn dependency:tree` |
| .NET | `dotnet list package --include-transitive` |
| Composer | `composer why <vendor/package>` |

Then check the candidate you are about to add against what is there:

```text
python3 scripts/reuse_scan.py deps --root . --add <package>
```

## Duplication that is not code

The same knowledge copied in two places drifts just like code. Look for, and keep one source of:

- constants and limits (a max upload size in the API, the UI and the docs)
- validation rules and regular expressions (an email pattern in three services)
- mappings and enums (status codes to messages, country lists)
- SQL fragments and query builders
- configuration values repeated across environments instead of inherited

## Conventions to copy from neighbouring files

Before writing, open the two or three files closest to your change and match:

- naming (files, types, functions, tests), and folder layout
- how errors are created, wrapped and returned
- how logging, metrics and tracing are called (which logger, which fields)
- how configuration and dependencies are passed in (constructor, container, context)
- how tests are structured (framework, fixtures, naming, where they live)

If the codebase has two conventions for the same thing, follow the newer one used in the same
module, and mention the inconsistency rather than adding a third.
