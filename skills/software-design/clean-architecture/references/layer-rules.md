# Layer rules: the checker, the schema and the limits

`scripts/layer_rules.py` turns the Dependency Rule into a file you can review. It scans source
text, maps each file to a layer, resolves imports and fails when an edge points outward.

## The rules file

```yaml
root: ../shop                       # source tree, relative to this file
layers:                             # first matching layer wins
  - name: domain
    paths: ["src/modules/*/domain/**"]
    namespaces: ["shop.domain", "Shop.Domain", "example.com/shop/domain"]
    allow: [domain, shared-kernel]
  - name: application
    paths: ["src/modules/*/application/**"]
    namespaces: ["shop.application", "Shop.Application", "example.com/shop/application"]
    allow: [application, domain, shared-kernel]
  - name: infrastructure
    paths: ["src/modules/*/infrastructure/**"]
    namespaces: ["shop.infrastructure", "Shop.Infrastructure", "example.com/shop/infrastructure"]
    allow: [infrastructure, application, domain, shared-platform]
  - name: interface
    paths: ["src/modules/*/interface/**"]
    namespaces: ["shop.interface", "Shop.Interface", "example.com/shop/interface"]
    allow: [interface, application, shared-platform]
  - name: shared-kernel
    paths: ["src/shared/kernel/**"]
    allow: [shared-kernel]
  - name: shared-platform
    paths: ["src/shared/platform/**"]
    allow: [shared-platform]

framework_imports:                  # any match in the domain layer fails
  - typeorm
  - "@nestjs/typeorm"
  - prisma
  - sequelize
  - hibernate
  - jakarta.persistence
  - springframework
  - gorm.io
  - sqlx
  - diesel
  - sea-orm
  - sqlalchemy
  - django.db
  - fastapi
  - microsoft.entityframeworkcore

forbid:                             # generic path rules, applied after the layer allowlist
  - from: ["**/dto/**", "**/*.dto.*", "**/api/**"]
    to: ["**/domain/**", "**/infrastructure/**"]
    message: "a DTO or published contract imports a domain entity or persistence type"
```

### Fields

| Field | Required | Meaning |
|---|---|---|
| `root` | Yes | Source tree. Relative to the rules file. |
| `layers` | Yes | Ordered list. The first layer whose `paths` match a file owns it. |
| `layers[].name` | Yes | Unique layer name used in `allow` and findings. |
| `layers[].paths` | Yes | Glob patterns relative to `root`. `*` matches within a segment; `**` matches any depth in common glob semantics. |
| `layers[].namespaces` | No | Import prefixes that point into the layer. Longest prefix wins. |
| `layers[].allow` | No | Layers this layer may import. Omit to allow every layer; cycles are still reported. |
| `framework_imports` | No | Substrings that must not appear in a domain import. |
| `forbid` | No | Extra path-to-path rules. `from` matches the source path; `to` matches the target path or import string. |
| `rust_crate_root` | No | Directory that `crate::` resolves to. Default: `root/src`. |
| `ignore` | No | File globs skipped entirely. Use for generated code, not for real violations. |

## Import resolution

| Language | Extracted forms | Resolution |
|---|---|---|
| TypeScript / JavaScript | `from "x"`, `import "x"`, `import("x")`, `require("x")` | Relative paths resolved with `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `/index.*` |
| Python | `import a.b`, `from a.b import x`, `from . import x` | Relative paths by file location; absolute packages by namespace |
| Go | `import "x"` and import blocks | Namespace prefix |
| Rust | `use crate::x`, `use super::x`, `use self::x`, `mod x;` | `crate::` against `rust_crate_root`; `super::` and `self::` against the file location |
| Java / Kotlin | `import a.b.C;`, `import static a.b.C.m;`, `import a.b.*` | Namespace prefix |
| C# | `using A.B;`, `global using A.B;`, `using static A.B;`, `using X = A.B;` | Namespace prefix |

An import that resolves to no declared layer is external and ignored. That is deliberate: a
domain file may import the language standard library or a pure utility, but it may not import
another layer.

## Findings

| Kind | Meaning | Default |
|---|---|---|
| `layer-violation` | A file in layer A imports layer B, and B is not in A's `allow` | FAIL |
| `framework-in-domain` | A domain file imports a pattern in `framework_imports` | FAIL |
| `forbidden-import` | A `forbid` rule matched | FAIL |
| `layer-cycle` | Two or more layers depend on each other | FAIL |

Output is sorted by file, line and kind. The first line is `PASS:` or `FAIL:`. `--json` prints
`schema_version`, `tool`, `ok`, `files`, `layers`, `findings` and `warnings`.

## Reading the findings

```text
[FAIL] layer-violation: src/modules/ordering/application/place_order.ts:2 imports ../infrastructure/order_repository (layer 'infrastructure' is not allowed from 'application'; allowed: application, domain, shared-kernel)
```

The fix is not to add `infrastructure` to `allow`. Define the port in `application` (or in
`domain` if the aggregate owns it), let the adapter implement it, and wire it in the composition
root.

## Language enforcement

The checker is a review aid, not a compiler. Use the language's own visibility mechanism where it
exists:

| Ecosystem | Mechanism | What it refuses |
|---|---|---|
| Go | `internal/` directory | Imports from outside the tree rooted at the parent of `internal` |
| Java | `module-info.java` with `exports` | Packages the module does not export |
| TypeScript / Node | `exports` in `package.json` | Subpaths not listed in `exports` |
| C# / .NET | `internal` plus one assembly per module | Internal types from another assembly |
| Rust | `pub(crate)`, private modules, crate boundaries | Items not visible outside their module or crate |
| Python | Leading underscore and `__all__` | Nothing; convention only |

## Exceptions

Do not add a permanent `ignore` for a layer. Use a dated exception with an owner:

```yaml
exceptions:
  - path: src/modules/legacy/infrastructure/order_repository.py
    rule: layer-violation
    owner: "payments team"
    remove_by: "2026-06-30"
    reason: "legacy adapter; port extraction tracked in PAY-184"
```

The checker reports every exception as a WARN so the list stays visible. A rule without a
`remove_by` date is invalid input.

## Limits

- Regex extraction, not a parser. It misses aliases, generated code, reflection, runtime imports,
  dependency injection by name, and fully qualified names used without an import.
- `*` and `**` are glob semantics, not a full path algebra. Test the rules against the real tree.
- A namespace prefix can hide the real target. Prefer relative imports in fixtures and declare
  path aliases explicitly.
- The checker proves import direction, not layer quality. A domain with no imports can still be an
  anemic data bag.
