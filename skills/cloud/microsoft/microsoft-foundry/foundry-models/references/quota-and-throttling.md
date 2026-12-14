# Quota and throttling for Foundry Models

Facts from "Manage Azure OpenAI in Microsoft Foundry Models quota" and "Understanding deployment types"
on Microsoft Learn. Re-check the quota and limits pages for model-specific numbers before sizing.

## How quota works

- Quota is an allowance per **subscription, region, model and deployment type**, in tokens per minute (TPM).
- You assign TPM to each deployment when you create it; the sum across deployments of that model,
  type and region cannot exceed the quota. Several deployments of the same model in one resource are allowed.
- Up to 30 resources per region per subscription.
- Quota is allocated in capacity units. Each unit carries a fixed RPM/TPM pair per model, so you cannot
  set TPM and RPM independently when deploying programmatically.

| Model family (examples from the docs) | 1 unit = RPM | 1 unit = TPM |
|---|---|---|
| Older chat models | 6 | 1,000 |
| o1 | 1 | 6,000 |
| o3, o4-mini | 1 | 1,000 |
| o3-mini, o1-mini, o3-pro | 1 | 10,000 |

## How limits are enforced

- **TPM** counts actual input plus generated tokens. A high maximum-output setting does not reserve tokens.
- **RPM** is evaluated over short windows, typically 1 or 10 seconds. A 600-RPM deployment is throttled
  if more than 10 requests arrive in one second.
- Over the limit, requests get **HTTP 429**; the response includes `retry-after-ms`.
- Every response carries `x-ratelimit-limit-requests`, `x-ratelimit-limit-tokens`,
  `x-ratelimit-remaining-requests`, `x-ratelimit-remaining-tokens`, `x-ratelimit-reset-requests`,
  `x-ratelimit-reset-tokens`.
- Failed requests still count toward the per-minute limit, so tight retry loops make throttling worse.
- Standard (pay-as-you-go) deployments share a pool. Under high demand the effective limit can be
  temporarily lower than configured (visible in `x-ratelimit-limit-tokens`); it typically resolves within hours.

## Retry rules

1. If `retry-after-ms` is present, wait that long.
2. Otherwise exponential backoff with random jitter.
3. Cap at about 5–10 attempts, then fail fast and surface the error.
4. Use either the SDK retries (`max_retries` on the Python OpenAI client; default 2) or your own
   library with SDK retries set to 0, never both.

## Reducing 429s

- Shorten prompts; cap output length to what the task needs.
- Smooth traffic within each minute; ramp new traffic gradually.
- Allocate TPM per deployment and rebalance using 24-hour and 7-day metric trends.
- Split load across deployments or regions; move non-urgent work to Batch deployments.
- For latency-sensitive production with frequent 429s, evaluate provisioned throughput (PTU).
  `ProvisionedUtilization` at or above 100% means provisioned calls are throttled with 429.

## Requesting more quota

- Foundry portal: project, **Manage > Quota**, **Token per minute** or **Provisioned throughput unit**
  tab, **Request quota** (portal flow is in public preview).
- Needs a role that can submit requests (for example **Quota Request Operator**); viewing quota needs
  **Cognitive Services Usages Reader** at subscription scope. Free tier subscriptions are not eligible.
- Requests are not guaranteed; unused existing quota lowers priority. Changes take up to 15 minutes.
- Sustained 429s below approved quota in production justify a support request.

## Sources

- [Manage Azure OpenAI in Microsoft Foundry Models quota](https://learn.microsoft.com/azure/foundry/openai/how-to/quota)
- [Understanding deployment types](https://learn.microsoft.com/azure/foundry/foundry-models/concepts/deployment-types)
- [Monitor model deployments](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/monitor-models)
