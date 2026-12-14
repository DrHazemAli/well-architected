# Workload identity federation (GitHub Actions and other OIDC issuers)

Workload identity federation lets software outside Azure exchange a token from its own identity
provider for a Microsoft Entra access token, with no secret stored anywhere. Summarized from the
Microsoft Learn pages listed at the end.

## How it works

1. You add a **federated identity credential** to either an app registration or a user-assigned
   managed identity. It names the external issuer, the subject (which workload) and the audience.
2. At run time the workload gets a token from its issuer (for GitHub Actions, the GitHub OIDC
   provider) and presents it to Microsoft Entra ID.
3. Entra ID checks issuer, subject and audience against the federated credential and returns an
   access token for the app or identity.
4. Azure RBAC on that app or identity decides what it can do.

## GitHub Actions values

| Field | Value |
|-------|-------|
| Issuer | `https://token.actions.githubusercontent.com` |
| Audience | `api://AzureADTokenExchange` |
| Subject, job tied to an environment | `repo:<org>/<repo>:environment:<name>` |
| Subject, branch | `repo:<org>/<repo>:ref:refs/heads/<branch>` |
| Subject, tag | `repo:<org>/<repo>:ref:refs/tags/<tag>` |
| Subject, pull request | `repo:<org>/<repo>:pull_request` (GitHub's OIDC reference; Microsoft's article writes `pull-request`, so confirm against the `sub` claim of a real token) |

Rules from the docs:

- Wildcards are not supported in any federated credential property; branch and tag patterns are
  not supported either. Create one credential per environment or branch.
- A maximum of 20 federated identity credentials can be added to one app or user-assigned
  managed identity.
- A wrong subject is not detected when you create the credential; the login step fails at token
  exchange time.

Prefer environment subjects for deployments: the GitHub environment can require reviewers and
hold environment-scoped secrets, and only jobs that run in that environment match the credential.

## Setup steps

1. Create a user-assigned managed identity (or an app registration) per deployment boundary, for
   example one per workload per environment.
2. Assign it the narrowest Azure role at the narrowest scope (for example Contributor on the
   workload's resource group, or a custom role).
3. Add the federated credential.

   On a user-assigned managed identity:

   ```bash
   az identity federated-credential create \
     --name github-orders-production \
     --identity-name id-deploy-orders \
     --resource-group rg-identity \
     --issuer https://token.actions.githubusercontent.com \
     --subject repo:contoso/orders:environment:production \
     --audiences api://AzureADTokenExchange
   ```

   On an app registration (`credential.json` holds `name`, `issuer`, `subject`, `description`
   and `audiences`):

   ```bash
   az ad app federated-credential create --id <application-client-id> --parameters credential.json
   ```

   ```json
   {
     "name": "github-orders-production",
     "issuer": "https://token.actions.githubusercontent.com",
     "subject": "repo:contoso/orders:environment:production",
     "description": "Deploy orders to production",
     "audiences": ["api://AzureADTokenExchange"]
   }
   ```

4. Store the client ID, tenant ID and subscription ID as GitHub secrets (`AZURE_CLIENT_ID`,
   `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`). These are identifiers, not credentials, but
   Microsoft's guidance keeps them in secrets; for public repositories use environment secrets.
5. In the workflow grant `id-token: write` and call `azure/login@v2` with those three values
   (see the snippet in the main `SKILL.md`).

GitHub's own documentation shows pinning `azure/login` to a full commit SHA; Microsoft's sample
uses the `@v2` tag. Pinning to a SHA is the stricter supply-chain choice.

## Review questions

- Does each credential's subject match exactly one environment or branch?
- Is the identity's role scoped to what the pipeline deploys, and nothing more?
- Do pull request workflows (from forks) have any federated credential? They usually should not
  have one with write access.
- Are old client secrets on the same app registration removed?

## Sources

- https://learn.microsoft.com/entra/workload-id/workload-identity-federation-create-trust
- https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect
- https://docs.github.com/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-azure
- https://docs.github.com/en/actions/reference/security/oidc
