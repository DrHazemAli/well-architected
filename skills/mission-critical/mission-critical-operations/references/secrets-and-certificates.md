# Secrets, keys and certificates

## Principles

- Prefer Microsoft Entra authentication with managed identities over keys and connection strings.
  The best secret is the one that does not exist.
- Deploy a Key Vault per regional stamp, and a separate vault for global resources, so a vault
  problem affects one stamp only.
- Rotate automatically and periodically, through code and pipelines, not by hand.
- Alert on near expiry as a safety net (Key Vault near-expiry notifications).
- Make applications re-retrieve a secret when an authorization failure occurs, so rotation never
  needs a restart or causes an outage.
- Enable soft delete and purge protection on production vaults (Microsoft strongly recommends
  both).

## Rotation patterns

| Credential | Pattern |
|------------|---------|
| Azure service access (storage, databases, messaging) | Managed identity; no secret to rotate |
| Third-party API keys with two active keys | Dual-key: update the inactive key, switch consumers, regenerate the old key |
| Single-key credentials | Version in Key Vault; consumers read latest; re-read on auth failure; overlap window |
| Certificates at the edge | Platform-managed certificates where possible (for example Front Door managed certificates) |
| Own certificates (edge or origin) | Key Vault-issued or imported, automated renewal, deployment of the new version by pipeline, expiry alerts well before expiry |
| Signing and encryption keys | Key rotation policy; keep old versions available for decrypt and verify |

Application pattern for re-retrieval (pseudo-code):

```text
call dependency with cached credential
if response is 401/403:
    refresh credential from Key Vault (bypass cache)
    retry once
    if still 401/403: raise (real authorization problem, alert)
```

## Key Vault and regional failure

From Microsoft's Key Vault reliability guidance:

- With Microsoft-managed failover (available in most paired regions), the vault is read-only after
  failover: properties, access policies and firewall settings cannot be changed; reading secrets,
  keys and certificates and cryptographic operations still work.
- With Private Link, the connection can take up to 20 minutes to re-establish after failover.
- Backups of individual secrets, keys and certificates give an offline copy, but restore only to a
  vault in the same subscription and geography, cannot be decrypted outside Azure, and are
  point-in-time snapshots. Do not rely on them alone.
- For stricter needs, use separate vaults per region and application logic to use the local one.

The mission-critical stamp pattern already does this: each stamp has its own vault populated by
the pipeline from the source of truth, so no stamp depends on another region's vault.

## Operational checklist

- [ ] Inventory of every secret, key and certificate with owner, consumer, expiry and rotation
      method.
- [ ] No secrets in code, pipeline variables in clear text, or configuration files.
- [ ] Rotation jobs tested in non-production, including the consumer side.
- [ ] Near-expiry alerts routed to the owning team with a runbook.
- [ ] Break-glass credentials stored offline, access monitored.
- [ ] Rotation of a compromised secret can run end to end within the incident time budget.
