# Model lifecycle and fine-tuning

Facts from "Foundry Models lifecycle and support policy", "Model versioning", "Training in Microsoft
Foundry" and "Manage fine-tuning costs" on Microsoft Learn.

## Lifecycle stages

| Stage | New deployments | Existing deployments |
|---|---|---|
| Preview | Yes | Yes; weights, runtime or API may change |
| Generally available | Yes | Yes |
| Legacy (optional) | Yes, until deprecation | Yes |
| Deprecated | Existing customers only | Yes |
| Retired | No | No; inference returns `410 Gone` |

- GA lifecycle: **18 months** from GA by default; deprecated at about 12 months. Anthropic, DeepSeek,
  Fireworks and Mistral AI GA models follow a **12-month** lifecycle.
- A replacement is usually named 90–120 days before retirement; it becomes testable in Global Standard
  about 90 days before and in provisioned regions about 30 days before.
- Notice: at least **60 days** for GA retirements, at least **30 days** for preview retirements or
  forced upgrades. Retirement dates cannot be extended; emergency retirements can shorten notice.
- Channels: email to subscription owners with active deployments, and Azure Service Health
  (filter `Azure OpenAI Service`). The Models API exposes `lifecycleStatus`, `deprecation.inference`,
  `deprecation.fineTune` and per-SKU `deprecationDate`.

## Upgrade options

| `versionUpgradeOption` | Behaviour | Good for |
|---|---|---|
| `OnceNewDefaultVersionAvailable` | Moves to each new default version | Dev/test, tolerant workloads |
| `OnceCurrentVersionExpired` | Moves only when the pinned version retires | Most production, with a planned test before the date |
| `NoAutoUpgrade` | Never moves; stops working at retirement | Strictly controlled workloads with an owner and a migration date |

- Auto-upgrade applies to Global Standard, Data Zone Standard and Standard deployments, region by
  region. Provisioned deployments are never auto-upgraded; migrate them manually.
- Azure announces a new default version at least two weeks before it becomes the default.

### Upgrade runbook

1. On notice, create a parallel deployment of the replacement (same type, small capacity).
2. Run the regression evaluation (`foundry-evaluation`) on the same dataset and evaluators.
3. Fix prompts or parsing for behaviour changes; re-evaluate.
4. Shift traffic gradually (gateway or app config), watch metrics, then retire the old deployment.

## Fine-tuning at a practical level

- Use it when prompt design, retrieval and model choice have plateaued and you have high-quality task data.
  It does not replace retrieval for current information or application-level safety controls.
- **Managed Training**: submit data and settings; Foundry runs the job. Methods: SFT (prompt and desired
  response), DPO (preferred and rejected responses), RFT (prompts and a grader; GPT-5 RFT is by invitation),
  distillation. **Programmed Training** (your own Python training loop) is in preview.
- Training types: **Standard** (in the resource's region, residency guaranteed), **Data zone** (US only
  today), **Global** (cheaper, data and weights copied to the training region), **Developer**
  (preemptible idle capacity, no residency guarantee).
- Keep separate training, validation and test sets; compare checkpoints on held-out tasks, not
  training loss; test RFT graders on correct, incorrect and adversarial answers.
- Deployment: serverless (Standard, Data Zone Standard, Global Standard, Developer, Provisioned) or
  managed compute (LoRA adapter serving on managed compute is preview).

## Fine-tuning costs

- SFT and DPO: training tokens x epochs x price per token. RFT: training hours x hourly rate plus grader tokens.
- Not billed: queue time, failed jobs, jobs cancelled before training starts.
- Serverless Standard/Global Standard hosting: tokens plus an **hourly hosting fee** for the fine-tuned
  model. Developer: tokens at Global Standard rates, no hosting fee, deleted after 24 hours.
  Provisioned: PTU-hours. Managed compute: GPU-hours while the deployment exists.
- Start small, limit validation runs, pick the smallest adequate grader, set budget alerts, and delete
  unused deployments.

## Sources

- [Foundry Models lifecycle and support policy](https://learn.microsoft.com/azure/foundry/openai/concepts/model-retirements)
- [Model versioning in Microsoft Foundry Models](https://learn.microsoft.com/azure/foundry/foundry-models/concepts/model-versions)
- [Azure OpenAI working with models](https://learn.microsoft.com/azure/foundry/openai/how-to/working-with-models)
- [Training in Microsoft Foundry](https://learn.microsoft.com/azure/foundry/fine-tuning/overview)
- [Manage fine-tuning costs](https://learn.microsoft.com/azure/foundry/fine-tuning/cost-management)
