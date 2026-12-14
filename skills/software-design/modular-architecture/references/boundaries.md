# Module boundaries: language enforcement and rules files

`scripts/arch_rules.py` enforces rules between modules from source text in any of six languages.
Where the language or package manager can also refuse imports of private code, use it as well:
the compiler catches deep imports that the module-level checker does not.

## What each ecosystem enforces

| Ecosystem | Mechanism | What it refuses | Checked here with |
|---|---|---|---|
| Go | A directory named `internal` | Imports of `a/b/internal/...` from packages outside the tree rooted at `a/b` (`use of internal package ... not allowed`) | `go build ./...` |
| Java | Module system: `module-info.java` with `exports pkg;` | Access to packages a module does not export (`package ... is not visible`) | `javac --module-path ...` |
| Node.js / TypeScript packages | `"exports"` in `package.json` | `require`/`import` of subpaths not listed (`ERR_PACKAGE_PATH_NOT_EXPORTED`) | `node` |
| C# / .NET | `internal` access modifier, one project per module | Use of internal types from another assembly (unless `InternalsVisibleTo`) | the compiler |
| Python | None; a leading underscore marks a name as private by convention | Nothing | `arch_rules.py` only |
| PHP | None beyond class member visibility | Nothing between namespaces | `arch_rules.py` only |

Language enforcement handles "do not reach into my internals". It cannot say "billing may never
use orders"; that rule lives in the rules file.

## Writing the rules file

```yaml
root: ../..                      # source tree, relative to this file
modules:                         # first match wins: specific modules before catch-alls
  - name: orders
    paths: ["src/orders/**"]     # * = one path segment, ** = any depth
    namespaces: ["@shop/orders", "Shop.Orders", 'App\Orders']
    allow: [billing, shared]     # allowlist; omit to allow everything (cycles are still checked)
    forbid: []                   # denylist, applied even without an allowlist
  - name: shared
    paths: ["src/shared/**"]
    namespaces: ["@shop/shared"]
    allow: []
```

- **namespaces** are the names other code uses to import the module: Python dotted packages,
  TypeScript path aliases or package names, Go import paths, Java/Kotlin packages, C# namespaces,
  PHP namespaces (single-quote them in YAML so the backslash stays literal). Relative imports
  (`./x`, `from .x import y`, `require __DIR__ . '/x.php'`) are resolved by path instead.
- Imports that match no namespace are external (frameworks, third-party packages) and ignored.
- Start with no `allow` lists to see the current graph, then tighten module by module.

## Reading the metrics

| Column | Meaning (files stand in for Martin's classes) |
|---|---|
| Ca | files in other modules that import this module |
| Ce | files in this module that import other modules |
| I | Ce / (Ca + Ce); 0 = everyone depends on it and it depends on nobody; 1 = the reverse; `-` = isolated |

A healthy graph reads top to bottom from I ≈ 1 (entry points, web, jobs) to I ≈ 0 (shared kernel,
core domain). `[WARN] unstable-dependency A -> B` means A is more stable than B yet depends on it:
either A should not need B, or B should be split so the part A needs is stable.

## Breaking a cycle

1. Find the edge that points from the more stable module to the less stable one; it is usually
   the one that should go.
2. If A needs data from B, let B pass it in the call, or let A keep its own copy updated by B's events.
3. If A needs behaviour from B, define the interface in A and let B implement it (dependency
   inversion), wired at the composition root.
4. If both need the same concept, move it into a lower module both may use.
5. Rerun the checker; the cycle line disappears only when no path closes the loop.
