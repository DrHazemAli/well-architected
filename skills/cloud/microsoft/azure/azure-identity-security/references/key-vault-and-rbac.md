# Key Vault and Azure RBAC

Summarized from the Microsoft Learn pages listed at the end.

## Key Vault design rules

| Rule | Detail |
|------|--------|
| Vault boundaries | Separate vaults per application, per environment (dev, preproduction, production) and per region, to limit the blast radius |
| Permission model | Azure RBAC. Microsoft says not to use legacy access policies for critical data: they have known weaknesses and no PIM support |
| Soft delete | Enabled; objects recoverable for 7 to 90 days |
| Purge protection | Enable it; it cannot be turned off afterwards |
| Network | Disable public network access and use private endpoints, or at least enable the Key Vault firewall |
| Access for apps | Managed identities with data-plane roles |
| Operations | Enable logging, use automatic rotation where the secret type supports it, and back up with the native backup feature |

Switching an existing vault from access policies to RBAC invalidates all access policy
permissions at once. Assign the equivalent roles first, or the switch causes an outage. Changing
the permission model needs Owner or User Access Administrator.

## Key Vault built-in roles

| Role | ID | Use |
|------|----|-----|
| Key Vault Administrator | `00482a5a-887f-4fb3-b363-3b7fe8e74483` | All data-plane operations; not for apps |
| Key Vault Reader | `21090545-7ca7-4776-b22c-e363652d74d2` | Read metadata, not secret values |
| Key Vault Secrets Officer | `b86a8fe4-44ce-4948-aee5-eccb2c155cd7` | Manage secrets (pipelines that write secrets) |
| Key Vault Secrets User | `4633458b-17de-408a-b874-0445c86b69e6` | Read secret values (apps, Key Vault references) |
| Key Vault Crypto Officer | `14b46e9e-c2b7-41b4-b07b-48a6ebf60603` | Manage keys |
| Key Vault Crypto User | `12338af0-0e69-4776-bea7-57ae8d297424` | Use keys for cryptographic operations |
| Key Vault Crypto Service Encryption User | `e147488a-f6f5-4113-8e2d-b22465e65bf6` | Customer-managed key wrap/unwrap for Azure services |
| Key Vault Certificates Officer | `a4417e6f-fecd-4de8-b567-7b0420556985` | Manage certificates |
| Key Vault Certificate User | `db79e9a7-68ee-4b58-9aeb-b90e7c24fcba` | Read certificate contents |
| Key Vault Purge Operator | `a68e7c17-0ab2-4c09-9a58-125dae29748c` | Purge soft-deleted vaults |
| Key Vault Data Access Administrator | `8b54135c-b56d-4d72-a534-26097cfdc8d8` | Manage role assignments for the Key Vault data roles |

**Key Vault Contributor** manages the vault resource only and grants no data access. Under the
legacy access policy model a control-plane Contributor can grant itself data access by editing
an access policy, which is another reason to use the RBAC model.

## Bicep: vault with RBAC and a role assignment

```bicep
param location string = resourceGroup().location
param vaultName string
@description('Object (principal) ID of the managed identity that reads secrets')
param appPrincipalId string

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: vaultName
  location: location
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true          // irreversible once set
    publicNetworkAccess: 'Disabled'      // reach the vault through a private endpoint
    networkAcls: {
      bypass: 'None'
      defaultAction: 'Deny'
    }
  }
}

var keyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'

resource secretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, appPrincipalId, keyVaultSecretsUser)
  scope: vault
  properties: {
    principalId: appPrincipalId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsUser)
    principalType: 'ServicePrincipal'    // managed identities are service principals
  }
}
```

Set `networkAcls.bypass` to `'AzureServices'` only if a trusted Microsoft service must reach the
vault through the firewall. The CLI equivalent of the role assignment:

```bash
az role assignment create \
  --role "4633458b-17de-408a-b874-0445c86b69e6" \
  --assignee <managed-identity-principal-id> \
  --scope /subscriptions/<sub-id>/resourceGroups/<rg>/providers/Microsoft.KeyVault/vaults/<vault-name>
```

## Azure RBAC practices

| Practice | Why |
|----------|-----|
| Grant least privilege at the narrowest scope | Limits what a compromised principal can reach |
| No more than three subscription Owners | Reduces exposure from a compromised owner; Defender for Cloud can monitor it |
| Use Microsoft Entra Privileged Identity Management for human privileged roles | Just-in-time, time-bound, audited access |
| Assign roles to groups, not individual users | Fewer assignments (they are limited per subscription), easier reviews |
| Reference roles by ID in scripts and IaC | Names can change; IDs do not |
| No wildcards in custom role `Actions` or `DataActions` | A wildcard silently grants operations added later |

Service principals and managed identities cannot use PIM, so keep their assignments narrow and
review them with the workload.

## RBAC review

List the role assignments at the workload's scopes (portal Access control (IAM), `az role
assignment list` or Resource Graph) and look for: Owner or Contributor held by apps; assignments
to individual users instead of groups; assignments whose principal shows as Unknown (deleted
identities, which Microsoft says to remove); custom roles with `*`.

## Sources

- https://learn.microsoft.com/azure/key-vault/general/best-practices
- https://learn.microsoft.com/azure/key-vault/general/rbac-guide
- https://learn.microsoft.com/azure/templates/microsoft.keyvault/vaults
- https://learn.microsoft.com/azure/templates/microsoft.authorization/roleassignments
- https://learn.microsoft.com/azure/role-based-access-control/best-practices
- https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/managed-identity-best-practice-recommendations
