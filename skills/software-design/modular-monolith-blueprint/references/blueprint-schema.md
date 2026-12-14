# Blueprint schema: every field, check and finding

`blueprint.yaml` is a small contract between a team and `scripts/blueprint_check.py`. It declares
the layout choices and the module inventory; the checker proves the tree still matches them.

## A complete manifest

```yaml
schema_version: 1
root: shop                         # source tree, relative to this file
blueprint: modular-monolith        # modular-monolith | layered-service | hexagonal-service | vertical-slice
module_api: api-folder             # api-folder | root-plus-internal | contracts-project
layer_layout: in-module            # in-module | separate-projects
dto_policy: boundary-specific      # boundary-specific | application-only | api-only
repository_ports: domain           # domain | application
edge_adapter: interface            # interface | presentation | web | entrypoints
shared_style: kernel-and-platform  # kernel-and-platform | building-blocks | seedwork | common | none
shared_paths:                      # required unless shared_style is none
  - src/shared/kernel
  - src/shared/platform
composition_root: src/bootstrap    # directory or file that wires adapters
data_ownership: true               # check schema-qualified writes
modules:
  - name: ordering
    path: src/modules/ordering
    owns: [ordering]               # schema or table prefix this module owns
  - name: billing
    path: src/modules/billing
    owns: [billing]
```

## Fields

| Field | Required | Values | Meaning |
|---|---|---|---|
| `schema_version` | Yes | `1` | Manifest version |
| `root` | Yes | path | Source tree relative to the manifest |
| `blueprint` | Yes | four values | Project type; informs the expected shape |
| `module_api` | Yes | three values | Where other modules may import from |
| `layer_layout` | Yes | two values | Layers inside one module or separate projects |
| `dto_policy` | Yes | three values | Where DTOs are expected |
| `repository_ports` | Yes | `domain` or `application` | Layer that declares repository interfaces |
| `edge_adapter` | Yes | four values | Folder name for inbound adapters |
| `shared_style` | Yes | five values | Naming convention for shared code |
| `shared_paths` | Unless `none` | paths | Directories that hold shared code |
| `composition_root` | Yes | path | Directory or file that constructs adapters |
| `data_ownership` | No | boolean | Turn on schema-qualified write checks |
| `modules` | Yes | list | Module name, path and owned schemas |

## Module API styles

| Style | Expected tree | Where other modules import | Enforcement |
|---|---|---|---|
| `api-folder` | `<module>/api/index.ts` (or `__init__.py`, `mod.rs`, `api.go`, `Api.cs`) | `<module>/api` | Checker plus package `exports` / lint |
| `root-plus-internal` | Public files in `<module>/`, private files in `<module>/internal/` | `<module>` root | Package-private, `internal/`, `pub(crate)`, compiler |
| `contracts-project` | `<module>/Contracts/` (or `contracts/`) | `<module>/Contracts` | Separate assembly or package |

## Layer layouts

| Layout | Expected folders | Best for |
|---|---|---|
| `in-module` | `domain`, `application`, `infrastructure`, `interface` | TypeScript, Python, Go, Rust, one project |
| `separate-projects` | `Domain`, `Application`, `Infrastructure`, `Api` (case-insensitive) | C#/.NET, Java modules, strong compile-time privacy |

## DTO policies

| Policy | Expected | Trade-off |
|---|---|---|
| `boundary-specific` | Published contracts in `api/`, use-case DTOs beside the use case, wire DTOs in the edge adapter | More mapping, cleanest boundaries |
| `application-only` | One DTO set under `application/dtos/` | Fewer classes, published contract and use case evolve together |
| `api-only` | One contract set under `api/` | Fewest classes, wire format coupled to the module API |

## Checks

| Finding | Trigger | Fix |
|---|---|---|
| `missing-path` | A module path, API entry, layer folder, shared path or composition root is absent | Create it or correct the manifest |
| `deep-import` | Module A imports a path in module B that is not B's public API | Import B's API; add a public contract if needed |
| `module-cycle` | A and B import each other directly or transitively through their APIs | Move the shared concept down, invert with a port, or use an event |
| `shared-leak` | A file under `shared_paths` imports a module | Move the code into the module that owns the concept |
| `foreign-table` | A migration under module A creates, alters, drops or writes a schema/table that A does not own | Move the migration to the owner or remove the write |
| `layer-order` | A layer folder is missing for the declared layout | Add the folder or change `layer_layout` |

## Example findings

```text
[FAIL] deep-import: src/modules/billing/application/place_order.ts:2 imports ../../ordering/infrastructure/order-repository (only src/modules/ordering/api is public)
[FAIL] module-cycle: ordering -> billing -> ordering
[FAIL] shared-leak: src/shared/kernel/money.ts:1 imports ../../modules/ordering/domain/order
[FAIL] foreign-table: src/modules/billing/migrations/002.sql:1 writes ordering.orders, owned by ordering
```

The fix is to change the dependency, not to add the path to an ignore list. If the dependency is
legitimate, the public API is missing a contract.

## Limits

- Static imports only. Dynamic imports, reflection, ORM relationships and SQL built at run time
  are not resolved.
- SQL ownership uses schema-qualified names (`ordering.orders`). Unqualified names are skipped
  because the checker cannot know the active schema.
- The checker proves the declared shape and the static edges. It does not prove that the modules
  are good bounded contexts, that the API is stable, or that runtime coupling is absent.
- A passing manifest is a floor, not a design review.
