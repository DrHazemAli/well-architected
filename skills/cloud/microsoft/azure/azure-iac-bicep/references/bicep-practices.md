# Bicep practices, modules and parameter files

## Language best practices (Microsoft guidance)

Parameters:

- Give every parameter a `@description`. Add `@minLength` and `@maxLength` to name parameters so invalid names fail at validation, not halfway through a deployment.
- Provide safe defaults (cheap, secure) so a test deployment works with minimal input. Never give secure parameters a default value (`secure-parameter-default` linter rule).
- Use `@allowed` sparingly; a long allowed list blocks valid values when Azure adds SKUs.
- Default `location` to `resourceGroup().location` and pass it explicitly to modules.

Variables and naming:

- Use lower camel case for symbolic names, parameters and variables.
- Variables do not need types; Bicep infers them.
- Build globally unique names with a prefix and `uniqueString(resourceGroup().id)` (deterministic per scope). Use `take()` and `toLower()` where the resource has length or casing rules.
- Do not put "name" in a resource's symbolic name; the symbol is the resource, not its name.

Resources:

- Use recent, pinned API versions. Turn on `use-recent-api-versions` if you want the linter to tell you when one ages out.
- Declare child resources with `parent:` or nesting; avoid building names like `'${account.name}/default/container'`.
- Reference resources you do not deploy with `existing`, including in another resource group with `scope:`.
- Rely on implicit dependencies through symbolic references; add `dependsOn` only for ordering Bicep cannot infer.
- Avoid `reference()` and `resourceId()` when a symbolic reference works.

Outputs:

- Never output secrets. Deployment outputs are stored in deployment history and readable by anyone with read access to the deployment. Output resource IDs and fetch secrets where they are needed, or use Key Vault.
- Tenant-scope deployments cannot create policy definitions or role assignments directly; deploy those at management group or subscription scope.

## Modules

| Source | Syntax | Use for |
|---|---|---|
| Local file | `module m './modules/app.bicep' = { ... }` (forward slashes) | Workload-specific composition |
| Private registry | `module m 'br:<registry>.azurecr.io/bicep/modules/app:1.2.0' = { ... }` or an alias from `bicepconfig.json` | Shared, versioned modules inside an organization |
| Public registry (AVM) | `module m 'br/public:avm/res/storage/storage-account:<version>' = { ... }` | Standard Azure resources |
| Template spec | `module m 'ts:<subscription-id>/<resource-group>/<spec-name>:<version>' = { ... }` | Organizations already standardized on template specs |

Notes:

- The module `name` property is optional; when omitted, Bicep generates a unique deployment name. Set it when you need stable, searchable deployment names.
- Use `scope:` to deploy a module to another resource group or subscription.
- Loops over modules run in parallel by default; `@batchSize(n)` limits concurrency.
- Read module outputs with `myModule.outputs.<name>`.
- Keep modules focused: one module per logical component, typed parameters, minimal outputs.

### Azure Verified Modules (AVM)

- AVM is Microsoft's program for officially supported, tested Bicep and Terraform modules.
- Classifications: **resource modules** (one primary resource with its common children and extension resources such as role assignments, locks, diagnostic settings, private endpoints), **pattern modules** (several resources composed into an architecture), and **utility modules**.
- Published to the public registry under `br/public:avm/res/...` and `br/public:avm/ptn/...`.
- Non-AVM modules have been retired from the public Bicep registry. Plan to move any references to them.
- Pin versions, read the module's README for parameters and defaults, and enable `use-recent-module-versions` to see when a newer version is available.

When to wrap AVM: if many teams need the same opinionated defaults (for example, Key Vault with purge protection, private endpoint and diagnostics), publish a thin wrapper module to your private registry that calls AVM with those defaults.

## Parameter files (`.bicepparam`)

```bicep
// main.prod.bicepparam
using 'main.bicep'

param workloadName = 'contoso'
param environmentName = 'prod'
param storageSkuName = 'Standard_GZRS'
param sqlAdminPassword = az.getSecret('<subscription-id>', '<resource-group>', '<key-vault-name>', '<secret-name>', '<secret-version>')
```

- `using` ties the parameters file to a template (local file, registry module or template spec), so the compiler type-checks every value.
- `using none` (Bicep 0.31.0 and later) declares a parameters file not tied to one template, for shared values.
- `extends` lets an environment file inherit from a base parameters file.
- `readEnvironmentVariable()` reads values from the pipeline environment.
- Use Key Vault references for secrets (`getSecret`); never commit secret values.
- Name files per environment: `main.dev.bicepparam`, `main.prod.bicepparam`.
- Deploy: `az deployment group create --name <deployment> --resource-group <rg> --parameters main.prod.bicepparam`. Inline `--parameters name=value` overrides take precedence over the file.
- Convert to JSON when a tool needs it: `az bicep build-params --file main.prod.bicepparam --outfile main.prod.parameters.json`.

## Linter

The linter runs during `bicep build`, `bicep lint`, `az bicep lint` and in the VS Code extension.
Configure it in `bicepconfig.json` next to (or above) the templates:

```json
{
  "analyzers": {
    "core": {
      "enabled": true,
      "rules": {
        "no-hardcoded-env-urls": { "level": "error" },
        "outputs-should-not-contain-secrets": { "level": "error" },
        "secure-parameter-default": { "level": "error" },
        "use-recent-api-versions": { "level": "warning" },
        "use-recent-module-versions": { "level": "warning" }
      }
    }
  }
}
```

- Levels: `error`, `warning`, `info`, `off`.
- `use-recent-api-versions` and `use-recent-module-versions` are off by default; turn them on deliberately and agree how the team responds to their warnings.
- Suppress a justified finding on one line with `#disable-next-line <rule> // reason`.
- In CI: `az bicep lint --file infra/main.bicep` (add `--diagnostics-format sarif` to publish results to code scanning tools).

## Reviewing someone else's Bicep

1. Read parameters: are defaults safe, names constrained, secrets marked `@secure()`?
2. Read outputs: anything secret, or anything only needed for debugging?
3. Scan resources for public network access, shared key access, missing diagnostic settings, missing zone redundancy in production, and hard-coded locations or URLs.
4. Check dependencies: unnecessary `dependsOn`, string-built IDs, missing `existing`.
5. Check API versions and module versions are pinned and current.
6. Run lint and what-if before approving.
