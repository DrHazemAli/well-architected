---
name: azure-identity-security
description: >-
  Secures Azure workloads with identity first: Microsoft Entra ID app registrations and OpenID
  Connect sign-in through MSAL, managed identities, workload identity federation (GitHub Actions
  OIDC with no stored secrets), least-privilege Azure RBAC, Key Vault with RBAC and purge
  protection, private endpoints with private DNS, Microsoft Defender for Cloud and Zero Trust
  principles. Use when the user asks how an Azure app should authenticate, how to remove secrets
  or connection strings, how to set up GitHub Actions to Azure, or how to lock down Key Vault.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, entra-id, managed-identity, workload-identity-federation, github-actions, oidc, rbac, key-vault, private-endpoint, defender-for-cloud, zero-trust"
---

# Azure Identity and Security

On Azure, identity is the main security boundary. The goal for most workloads is **no secrets
at all**: apps reach Azure services with managed identities, pipelines reach Azure with workload
identity federation, users sign in through Microsoft Entra ID with MSAL, and permissions are
granted with Azure RBAC at the narrowest useful scope. Where a secret cannot be avoided (a
third-party API key), it lives in Key Vault and is read by a managed identity. Network
isolation (private endpoints) and posture management (Defender for Cloud) add depth, but they do
not replace identity.

## When to use

- Designing how an app, function or container authenticates to Azure SQL, Cosmos DB, Storage,
  Service Bus or Key Vault.
- Removing connection strings, keys and client secrets from code, config and pipelines.
- Setting up GitHub Actions (or another OIDC issuer) to deploy to Azure without stored credentials.
- Adding user sign-in to a web app or API with Microsoft Entra ID.
- Reviewing Azure RBAC assignments, Key Vault configuration or private endpoint DNS.
- Answering the WAF security checklist items on identity, secrets and network segmentation.

## When not to use

- Tenant-wide identity governance, conditional access design, B2B/B2C and lifecycle processes:
  use `enterprise-identity-access`.
- Landing zone policy and management group RBAC design: use `azure-landing-zones`.
- Threat modeling and compliance mapping: use `threat-modeling-compliance`.
- Application-level security (input validation, OWASP issues): use `security-practices`.

## Core principles

1. **Zero Trust.** Microsoft's three principles: verify explicitly, use least privilege access,
   and assume compromise (previously "assume breach").
2. **Identities, not secrets.** Managed identities for Azure-hosted code; workload identity
   federation for code running elsewhere (GitHub Actions, Kubernetes, other clouds).
3. **Least privilege, narrow scope.** Assign the most specific built-in role at the smallest scope
   (resource, then resource group); avoid Owner and wildcard custom roles.
4. **Separate control plane from data plane.** Reading a Key Vault secret, a Cosmos DB item or a
   blob needs a data-plane role; Contributor on the resource does not grant data access in RBAC mode.
5. **Use the libraries.** MSAL for user sign-in and tokens, Azure Identity (`DefaultAzureCredential`
   in development, a specific credential in production) for service access. Do not hand-roll OAuth.

## Workflow

### 1. Inventory the trust relationships

For each connection, record: caller (user, app, pipeline, external system), target (service and
resource), operation (read, write, admin), current credential (key, connection string, secret,
certificate, identity) and where that credential is stored.

### 2. Choose the identity per caller (decision guide below)

### 3. Grant access

- Pick the built-in data-plane role (for example Key Vault Secrets User, Storage Blob Data Reader,
  Cosmos DB Built-in Data Contributor, a SQL database role).
- Assign at the resource scope to the identity (or to a group for humans).
- Use role definition IDs, not names, in IaC.

### 4. Remove the old credential

- Switch the app to token-based auth, deploy, verify.
- Disable local or key auth where the service supports it (`disableLocalAuth`, shared key access).
- Rotate and delete the old keys; remove them from config, pipelines and Key Vault.

### 5. Isolate and monitor

- Disable public network access on data services and Key Vault where clients can use private
  endpoints; integrate private DNS centrally ([references/network-isolation.md](references/network-isolation.md)).
- Enable Defender for Cloud (at least foundational CSPM) and the relevant workload plans; review
  secure score recommendations.
- Send Key Vault and Entra sign-in logs to Log Analytics (see `azure-observability`).

### 6. Produce

- Identity map (caller → identity → role → scope), with no remaining secrets or a dated plan.
- IaC for identities, role assignments, federated credentials and Key Vault.
- A list of residual secrets with owner, storage location and rotation plan.

## Decision guide

| Caller | Use | Why |
|--------|-----|-----|
| Code on Azure compute (App Service, Functions, Container Apps, AKS, VMs) calling Azure services | **Managed identity** (user-assigned in most cases) | No credential to store or rotate |
| Several resources that share the same access, or resources recreated often | **User-assigned managed identity** | Microsoft calls user-assigned identities more efficient in a broader range of scenarios; lifecycle is independent of the resource |
| Each resource needs its own identity and permissions, deleted with the resource | **System-assigned managed identity** | Identity is deleted with the resource (its role assignments are not) |
| GitHub Actions, Kubernetes, another cloud or any platform that issues OIDC tokens | **Workload identity federation** (federated credential on an app registration or a user-assigned managed identity) | The platform's token is exchanged for a Microsoft Entra token; no secret |
| Users signing in to a web app | **App registration + OIDC** via MSAL (authorization code flow) | Standard, supported flows |
| Web API calling another API on behalf of the user | **On-behalf-of flow** | Keeps the user context |
| Daemon calling an API with no user | **Client credentials flow**, with a managed identity or federated credential where possible | Avoid long-lived client secrets |
| Third-party API key | **Key Vault secret** read by managed identity, or an App Service/Functions Key Vault reference | Central storage, audit, rotation |

### Managed identity vs workload identity federation

Both remove secrets. If the code runs on an Azure resource that supports managed identity, use
managed identity. If it runs elsewhere but its platform issues OIDC tokens, federate.

## Patterns and anti-patterns

Service access without secrets (C#). In development `DefaultAzureCredential` picks up your Azure
CLI or Visual Studio sign-in; in production Microsoft recommends a specific credential:

```csharp
using Azure.Identity;

TokenCredential credential = builder.Environment.IsProduction()
    ? new ManagedIdentityCredential(ManagedIdentityId.FromUserAssignedClientId(userAssignedClientId))
    : new DefaultAzureCredential();
```

Alternatively keep `DefaultAzureCredential` and set the environment variable
`AZURE_TOKEN_CREDENTIALS=prod` in production so that developer tool credentials are excluded
(individual credential names are accepted from Azure.Identity 1.15.0).

GitHub Actions to Azure with OIDC (no client secret stored):

```yaml
permissions:
  id-token: write   # required to request the OIDC token
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production        # matches the federated credential subject
    steps:
      - uses: azure/login@v2
        with:
          client-id: ${{ secrets.AZURE_CLIENT_ID }}
          tenant-id: ${{ secrets.AZURE_TENANT_ID }}
          subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}
      - uses: azure/cli@v2
        with:
          azcliversion: latest
          inlineScript: az account show
```

```bash
# Federated credential on a user-assigned managed identity for that environment:
az identity federated-credential create \
  --name github-orders-production \
  --identity-name id-deploy-orders \
  --resource-group rg-identity \
  --issuer https://token.actions.githubusercontent.com \
  --subject repo:contoso/orders:environment:production \
  --audiences api://AzureADTokenExchange
```

Key Vault reference in App Service or Functions app settings (the app's managed identity needs
Key Vault Secrets User on the vault):

```text
@Microsoft.KeyVault(SecretUri=https://kv-orders-prod.vault.azure.net/secrets/PaymentApiKey)
```

```text
✅ Managed identity + Storage Blob Data Contributor on one storage account.
❌ Storage account key in an app setting, or Contributor on the subscription "to make it work".
```

```text
✅ Federated credential subject repo:contoso/orders:environment:production, with the GitHub
   environment protected by required reviewers.
❌ A client secret in GitHub secrets that never expires.
```

## Checklist

- [ ] No connection strings, account keys or client secrets in code, config files or pipeline variables
- [ ] Azure-hosted code uses managed identities; external pipelines use workload identity federation
- [ ] Federated credential subjects pinned to environment or branch, not broader than needed
- [ ] Role assignments use built-in data-plane roles at resource scope; no Owner or `*` custom roles for apps
- [ ] At most three subscription Owners; privileged roles through PIM for humans
- [ ] Key Vault: RBAC authorization, soft delete and purge protection on, public access disabled or firewalled, one vault per app per environment per region
- [ ] Local/key auth disabled where the service supports it (for example Cosmos DB `disableLocalAuth`)
- [ ] Private endpoints with centrally managed private DNS zones linked to all VNets that resolve them
- [ ] Defender for Cloud enabled with plans that match the workload; secure score reviewed
- [ ] User sign-in uses MSAL with the authorization code flow; APIs accept only tokens issued for their own app ID

## Sharp edges

- **Role assignments outlive their identity.** Deleting a system- or user-assigned identity does
  not delete its role assignments; remove them in IaC so you do not hit the per-subscription limit.
- **Managed identity tokens are cached** per resource URI for around 24 hours, so a role or group
  change can take hours to apply, and you cannot force a refresh.
- **Federated credential subject mismatch** fails only at token exchange time, with an error in
  the pipeline; there are no wildcards, and an app or identity has a limit of 20 federated
  credentials.
- **`environment:` vs `ref:` subjects.** If the job declares `environment`, the subject uses the
  environment form, not the branch form.
- **Key Vault Contributor** is a control-plane role; with the legacy access policy model it can
  grant itself data access. Use the RBAC permission model.
- **Purge protection is irreversible** once enabled; soft-delete retention is 7–90 days.
- **Disabling Key Vault public access** blocks data-plane connections, but the vault's public DNS
  name still resolves by design.
- **Private endpoint without DNS** — clients keep resolving the public IP. Each service needs its
  `privatelink` zone linked to the VNets, and on-premises resolvers must forward to Azure (for
  example through DNS Private Resolver).
- **Service principals cannot use PIM**; keep their roles narrow and permanent instead of broad.
- **`DefaultAzureCredential` in production** tries credentials in sequence (overhead), and
  environment variables set on the host can change which one it uses; use a specific credential or
  `AZURE_TOKEN_CREDENTIALS=prod`.

## Related skills

- `enterprise-identity-access` — tenant-level identity architecture and governance.
- `azure-landing-zones` — policy, management groups, platform RBAC.
- `azure-data-services` — passwordless access to SQL, Cosmos DB, PostgreSQL, Storage, Redis.
- `azure-app-hosting` — where managed identities and Key Vault references are configured.
- `azure-iac-bicep` — modules for identities and role assignments.
- `devops-cicd` — pipeline design around OIDC.
- `threat-modeling-compliance`, `security-practices` — threats and app-level controls.

## Reference files

| File | Read it when |
|------|--------------|
| [references/workload-identity-federation.md](references/workload-identity-federation.md) | Connecting GitHub Actions or another OIDC issuer to Azure |
| [references/key-vault-and-rbac.md](references/key-vault-and-rbac.md) | Writing Bicep for Key Vault, role assignments and RBAC reviews |
| [references/network-isolation.md](references/network-isolation.md) | Planning private endpoints and private DNS zones |
| [references/app-authentication.md](references/app-authentication.md) | Adding user sign-in and API protection with Entra ID |

## Sources

- [Configure an app to trust an external identity provider](https://learn.microsoft.com/entra/workload-id/workload-identity-federation-create-trust) — federated credentials, subjects, limits.
- [Use GitHub Actions to connect to Azure](https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect) — `azure/login` with OIDC.
- [Managed identity best practice recommendations](https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/managed-identity-best-practice-recommendations) — user- vs system-assigned, caching.
- [Credential chains in the Azure Identity library for .NET](https://learn.microsoft.com/dotnet/azure/sdk/authentication/credential-chains) — DefaultAzureCredential order and production guidance.
- [Azure Key Vault best practices](https://learn.microsoft.com/azure/key-vault/general/best-practices) and [Azure RBAC for Key Vault](https://learn.microsoft.com/azure/key-vault/general/rbac-guide) — vault design and roles.
- [Best practices for Azure RBAC](https://learn.microsoft.com/azure/role-based-access-control/best-practices) — least privilege and owners.
- [Private Link and DNS integration at scale](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/private-link-and-dns-integration-at-scale) and [private endpoint DNS zone values](https://learn.microsoft.com/azure/private-link/private-endpoint-dns) — DNS design.
- [What is Microsoft Defender for Cloud?](https://learn.microsoft.com/azure/defender-for-cloud/defender-for-cloud-introduction) — CSPM and workload protection.
- [Zero Trust overview](https://learn.microsoft.com/security/zero-trust/zero-trust-overview) — principles.
- [OAuth 2.0 and OpenID Connect in the Microsoft identity platform](https://learn.microsoft.com/entra/identity-platform/v2-protocols) — app registration, tokens, flows.
- [Use Key Vault references for App Service and Azure Functions](https://learn.microsoft.com/azure/app-service/app-service-key-vault-references) — reference syntax.
