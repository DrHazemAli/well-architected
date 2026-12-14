# Deployment and networking details

## App Service deployment slots

Source: [Set up staging environments in Azure App Service](https://learn.microsoft.com/azure/app-service/deploy-staging-slots).

- Multiple slots require **Standard, Premium or Isolated** tiers; slots have no extra charge
  (Standard supports five). Slots share the plan's compute, so load on staging affects production.
- **What a swap does:** applies the target slot's slot-specific settings to the source instances
  (restart), waits for all instances, warms them up (HTTP request to `/` or the
  `applicationInitialization` pages; `WEBSITE_SWAP_WARMUP_PING_PATH` and
  `WEBSITE_SWAP_WARMUP_PING_STATUSES` customize it), switches routing, then restarts the old
  production instances in the source slot. The target slot stays online; long-running operations
  on the old instances are abandoned.
- **Swapped with content:** framework versions, platform bitness, WebSockets, app settings and
  connection strings not marked as slot settings, handler mappings, public certificates, WebJobs
  content, hybrid connections, service endpoints, path mappings.
- **Stay with the slot:** publishing endpoints, custom domains, non-public certificates and TLS
  settings, scale settings, WebJobs schedulers, IP restrictions, Always On, diagnostic settings,
  CORS, **managed identities**, `_EXTENSION_VERSION` settings, Service Connector settings,
  **virtual network integration**. Mark environment-specific settings as **deployment slot settings**.
- **Swap with preview** (multi-phase) lets you test with production settings before completing;
  not supported with App Service authentication enabled.
- **Auto swap** is not supported on Linux or Web App for Containers.

```bash
az webapp deployment slot create --name <app> --resource-group <rg> --slot staging
az webapp deployment slot swap -g <rg> -n <app> --slot staging --target-slot production
# multi-phase: --action preview, then --action swap (or --action reset to cancel)
```

## Container Apps revisions

Source: [Revisions in Azure Container Apps](https://learn.microsoft.com/azure/container-apps/revisions).

| Mode | Use for |
|------|---------|
| Single (default) | Simple zero-downtime updates: traffic moves only after the new revision is provisioned, scaled to the previous replica count and passing startup and readiness probes; failed updates keep traffic on the old revision |
| Multiple | Blue-green, A/B, canary with percentage traffic splitting; you deactivate old revisions |
| Deployment labels (preview) | Named labels such as `staging`/`prod` for swapping and rollback |

- Changes to `properties.template` (image, containers, scale rules, revision suffix) create a new
  revision. Changes to `properties.configuration` (secrets, ingress, traffic rules, registries,
  Dapr, revision mode) apply to all revisions and do not create one. Revisions must restart to
  pick up new secret values.
- Labels give a stable URL for a specific revision; one label maps to one revision at a time.
- Up to 100 inactive revisions are kept by default; inactive revisions are not charged.

## Zone redundancy summary

| Service | Requirement | Changeable later? |
|---------|-------------|-------------------|
| App Service plan | Premium v2–v4 in a zone-enabled region; ≥2 instances (enforced and billed); scale unit must support zones | Yes, if the plan's scale unit supports zones; otherwise new plan in a new resource group |
| Container Apps environment | VNet with dedicated subnet; ≥2 replicas per app | No: creation only |
| Functions Flex Consumption | ZRS host storage; ≥2 always-ready per function group | See reliability page |
| Functions Premium | ZRS host storage; minimum 2 instances | No: plan creation only |
| AKS | Spread node pools across zones | Check the AKS reliability guide before changing existing pools |

Sources: [App Service reliability](https://learn.microsoft.com/azure/reliability/reliability-app-service),
[Configure zone redundancy (App Service)](https://learn.microsoft.com/azure/app-service/configure-zone-redundancy),
[Container Apps reliability](https://learn.microsoft.com/azure/reliability/reliability-azure-container-apps),
[Functions reliability](https://learn.microsoft.com/azure/reliability/reliability-functions).

## Networking

### App Service and Functions

- **Inbound private:** private endpoint (private DNS zone `privatelink.azurewebsites.net`; the
  SCM/Kudu site needs its own record `scm.privatelink.azurewebsites.net`), then disable public access.
- **Outbound to private resources:** VNet integration, with NSGs on the integration subnet. Linux
  apps that reach private endpoints must route all traffic through the VNet
  (`vnetRouteAllEnabled: true`), except Flex Consumption where this is automatic.
- **Internet-facing:** put Azure Front Door or Application Gateway with WAF in front.
- **Hardening (Well-Architected service guide):** HTTPS only, TLS 1.2+, disable basic auth, FTP and
  remote debugging, restrictive CORS.

### Container Apps

- Environment in your VNet: workload profiles environments need a dedicated subnet of /27 or
  larger delegated to `Microsoft.App/environments`; legacy consumption-only environments need /23
  and must not be delegated.
- `internal: true` (CLI `--internal-only`) creates an environment with no public IP.

```bash
az containerapp env create \
  --name <env> --resource-group <rg> --location <region> \
  --infrastructure-subnet-resource-id <subnet-id> \
  --internal-only
```

### Static Web Apps

- Managed Functions APIs on every plan; bring-your-own backends (Functions, API Management, App
  Service, Container Apps) need the Standard plan, one backend type per environment, and cannot
  be network-isolated.

## Secrets in app settings: Key Vault references

Source: [Key Vault references in App Service and Functions](https://learn.microsoft.com/azure/app-service/app-service-key-vault-references).

```text
@Microsoft.KeyVault(SecretUri=https://<vault>.vault.azure.net/secrets/<name>)
@Microsoft.KeyVault(VaultName=<vault>;SecretName=<name>)
```

- Uses the system-assigned identity by default; set `keyVaultReferenceIdentity` to a
  user-assigned identity's resource ID to use that instead.
- The identity needs **Key Vault Secrets User** (RBAC vaults).
- Without a version, the app picks up new versions within 24 hours; any configuration change
  forces an immediate refetch.
- If a reference cannot be resolved, the literal `@Microsoft.KeyVault(...)` string becomes the
  setting value; check reference status in the portal.

## Multi-region

App Service, Container Apps and Functions are single-region services. For regional resilience:
deploy to each region, replicate images (Azure Container Registry geo-replication for containers),
route with Front Door or Traffic Manager, and replicate data yourself. Hand off to
`global-traffic-routing` and `multi-region-data`.
