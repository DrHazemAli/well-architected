# Cost Optimization pillar: checklist and trade-offs

Goal: deliver sufficient return on investment. Design principles: **Develop cost-management
discipline**, **Design with a cost-efficiency mindset**, **Design for usage optimization**,
**Design for rate optimization**, **Monitor and optimize over time**.

Paraphrased from the
[Cost Optimization design review checklist](https://learn.microsoft.com/azure/well-architected/cost-optimization/checklist).

## Checklist (CO:01–CO:14)

| Code | Recommendation (paraphrased) | What to look for | Guide |
|------|------------------------------|------------------|-------|
| CO:01 | Build a culture of financial responsibility: training, accountability, tooling and automation. | Named cost owner, cost reviews in team rituals. | [Culture](https://learn.microsoft.com/azure/well-architected/cost-optimization/create-culture-financial-responsibility) |
| CO:02 | Create and maintain a cost model (initial, run rate, ongoing) and a budget with buffer. | Pricing calculator estimate or spreadsheet, linked to expected usage. | [Cost model](https://learn.microsoft.com/azure/well-architected/cost-optimization/cost-model) |
| CO:03 | Collect and review daily cost data, including amortized prepaid costs, trends and forecasts; alert on thresholds and anomalies. | Cost Management views, budgets with alerts, anomaly alerts. | [Cost data](https://learn.microsoft.com/azure/well-architected/cost-optimization/collect-review-cost-data) |
| CO:04 | Set spending guardrails: release gates, policies, resource limits, access controls; prefer automation. | Azure Policy for allowed SKUs/regions, budgets per subscription, tag enforcement. | [Guardrails](https://learn.microsoft.com/azure/well-architected/cost-optimization/set-spending-guardrails) |
| CO:05 | Get the best rates: regions, tiers, consumption vs commitment pricing, license portability, purchasing plans. | Reservations or savings plans for steady load, Azure Hybrid Benefit where licensed. | [Rates](https://learn.microsoft.com/azure/well-architected/cost-optimization/get-best-rates) |
| CO:06 | Understand billing increments (meters) and align usage to them; use a proof of concept for major cost drivers. | Knowledge of how each major service bills (per hour, per RU/s, per GB, per execution). | [Billing increments](https://learn.microsoft.com/azure/well-architected/cost-optimization/align-usage-to-billing-increments) |
| CO:07 | Remove or optimize legacy, unneeded and underused components. | Advisor cost recommendations, orphaned disks and IPs, idle environments. | [Component costs](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-component-costs) |
| CO:08 | Optimize environment costs; nonproduction should emulate production with deliberate trade-offs. | Smaller SKUs, schedules or auto-shutdown for dev/test, Dev/Test pricing where eligible. | [Environments](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-environment-costs) |
| CO:09 | Align each flow's cost with its priority. | High-cost features serving low-priority flows. | [Flow costs](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-flow-costs) |
| CO:10 | Optimize data costs: tiering, retention, volume, replication, backups, formats, storage choice. | Blob lifecycle management, log retention, redundancy level matched to need. | [Data costs](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-data-costs) |
| CO:11 | Optimize code so it needs fewer or cheaper resources. | Chatty data access, inefficient queries consuming RU/s or DTUs. | [Code costs](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-code-costs) |
| CO:12 | Optimize scaling within scale units; align with the cost model; control demand and supply. | Autoscale min/max, scale-in rules, throttling and queueing. | [Scaling costs](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-scaling-costs) |
| CO:13 | Optimize personnel time: reduce noise, build times; improve debugging and production mocking. | Alert noise, slow pipelines, manual toil. | [Personnel time](https://learn.microsoft.com/azure/well-architected/cost-optimization/optimize-personnel-time) |
| CO:14 | Consolidate resources and responsibilities; use centralized shared services where sensible. | Many tiny plans or databases that could share capacity (elastic pools, shared plans). | [Consolidation](https://learn.microsoft.com/azure/well-architected/cost-optimization/consolidation) |

## Trade-offs (from Microsoft's cost trade-offs page)

| Against | Trade-off |
|---------|-----------|
| Reliability | Under-provisioning, consolidation or reduced redundancy raise failure risk; less DR testing and fewer backups slow recovery; some cost patterns (CDN, event-driven scaling) add complexity. |
| Security | Cutting controls weakens defense in depth; cost patterns can add surface area; sharing resources removes segmentation. |
| Operational Excellence | Cutting testing, documentation or automation causes rework; less telemetry weakens incident response; deferring maintenance and patches adds risk. |
| Performance Efficiency | Downsizing or aggressive scale-in can fail under spikes or cause flapping; skipping performance work lets it degrade. |

Source: [Cost Optimization trade-offs](https://learn.microsoft.com/azure/well-architected/cost-optimization/tradeoffs).

## Questions to ask the team

1. What is the monthly budget, and who is alerted when the forecast exceeds it?
2. Which three meters drive most of the bill, and how do they scale with usage?
3. Which resources run 24/7 but are used only in working hours?
4. Is steady baseline usage covered by reservations or savings plans?
