# CI/CD for Bicep with GitHub Actions and OpenID Connect

## Why OIDC

With OpenID Connect, the workflow requests a short-lived token from GitHub and exchanges it with
Microsoft Entra ID for an Azure access token. Nothing long-lived is stored in GitHub: the
`AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` values are identifiers, not
credentials. Trust is defined by a **federated identity credential** on a Microsoft Entra app
registration or on a user-assigned managed identity.

## Set up the identity

Option A: user-assigned managed identity (no app registration needed):

```bash
az identity create --name id-github-infra --resource-group rg-identity

az identity federated-credential create \
  --name github-main \
  --identity-name id-github-infra \
  --resource-group rg-identity \
  --issuer https://token.actions.githubusercontent.com \
  --subject repo:contoso/infra:ref:refs/heads/main \
  --audiences api://AzureADTokenExchange
```

Option B: app registration, with the credential described in a JSON file:

```json
{
  "name": "github-env-prod",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:contoso/infra:environment:prod",
  "audiences": ["api://AzureADTokenExchange"]
}
```

```bash
az ad app federated-credential create --id <app-object-id> --parameters ./credential.json
```

Issuer, subject and audience must match the token exactly. A wrong subject is accepted when you
create the credential; the error appears only when the token exchange fails in the workflow.
The recommended audience is `api://AzureADTokenExchange` (sovereign clouds use their own value,
for example `api://AzureADTokenExchangeUSGov`).

## Subject claims

| Workflow situation | Subject (`sub`) format |
|---|---|
| Job with `environment: prod` | `repo:<owner>/<repo>:environment:prod` |
| Job without environment, triggered from a branch | `repo:<owner>/<repo>:ref:refs/heads/main` |
| Job without environment, triggered from a tag | `repo:<owner>/<repo>:ref:refs/tags/v1.0.0` |
| Job without environment, triggered by a pull request | `repo:<owner>/<repo>:pull_request` |

- A job that declares `environment:` always presents the environment subject, whatever branch triggered it.
- Pattern matching is not supported in plain subjects; one federated credential per subject, or use a flexible claims-matching expression where your Entra configuration supports it.
- **Immutable subject claims:** GitHub repositories created after 15 July 2026, and repositories renamed or transferred after that date, use a default subject that includes owner and repository IDs, for example `repo:contoso@123456/infra@456789:ref:refs/heads/main`. Older repositories keep the previous format unless they opt in. Not available on GitHub Enterprise Server. Configure the subject your repository actually presents.

## Role assignments for the deployment identity

- Assign at the narrowest scope that works (resource group rather than subscription).
- **Contributor** can create resources but not role assignments. If templates create role assignments, the identity also needs permission to write role assignments; constrain it (for example with role assignment conditions limiting which roles it may assign) rather than granting Owner.
- Use separate identities for non-production and production, bound to different GitHub environments.
- The what-if job on pull requests may be able to use a less privileged identity with the `ProviderNoRbac` validation level; test this for your templates, otherwise give it the same rights as the deploy job.

## Workflow structure

```text
pull_request ─► lint/build ─► what-if (comment or job summary for reviewers)
push to main ─► lint/build ─► what-if ─► deploy dev (environment: dev)
                                     └─► deploy prod (environment: prod, required reviewers)
```

Essentials:

```yaml
permissions:
  id-token: write   # required for OIDC
  contents: read

steps:
  - uses: actions/checkout@v7
  - uses: azure/login@v3
    with:
      client-id: ${{ secrets.AZURE_CLIENT_ID }}
      tenant-id: ${{ secrets.AZURE_TENANT_ID }}
      subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}
  - uses: azure/bicep-deploy@v2
    with:
      type: deployment
      operation: create
      scope: resourceGroup
      subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}
      resource-group-name: rg-contoso-dev
      parameters-file: infra/main.dev.bicepparam
```

The complete starter is in `assets/workflows/deploy-infra.yml`.

## `azure/bicep-deploy` inputs worth knowing

| Input | Values | Notes |
|---|---|---|
| `type` | `deployment`, `deploymentStack` | Stacks add lifecycle management |
| `operation` | `create`, `validate`, `whatIf` (deployment); `create`, `delete`, `validate` (stack) | |
| `scope` | `tenant`, `managementGroup`, `subscription`, `resourceGroup` | |
| `template-file`, `parameters-file`, `parameters` | Paths or inline values | A `.bicepparam` file brings its template through `using` |
| `what-if-exclude-change-types` | Change types to hide | Reduces noise in what-if output |
| `validation-level` | Same levels as the CLI `--validation-level` | |
| `action-on-unmanage-resources`, `action-on-unmanage-resourcegroups`, `action-on-unmanage-managementgroup` | `delete`, `detach` | Stack lifecycle |
| `deny-settings-mode` | Stack deny setting | |
| `bicep-version` | Pin the Bicep version used | Reproducible builds |
| `masked-outputs` | Output names to mask in logs | Defense in depth; still avoid secret outputs |

## Pipeline hygiene

- Pin action major versions at minimum; consider pinning to commit SHAs for supply-chain control.
- Use `concurrency` so two deployments to the same environment do not overlap.
- Protect production with GitHub environments: required reviewers, branch restrictions, wait timers.
- Keep parameter files for production in the same repository and review them like code.
- Store what-if output as a job summary or pull request comment so reviewers read it before approving.
- Never echo tokens or deployment outputs that could contain sensitive values.
