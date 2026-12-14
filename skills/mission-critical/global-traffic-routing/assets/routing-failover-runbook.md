# Runbook: global routing actions

| Field | Value |
|-------|-------|
| Owner | |
| Last tested (UTC) | |
| Front Door profile / origin groups | |
| Traffic Manager profile (if redundant routing) | |
| Scripts location (runnable without portal) | |

## A. Remove one stamp from rotation

Use when: a stamp is Unhealthy but probes have not removed it, or before planned maintenance.

1. Confirm in the health model which stamp and which flows are affected.
2. Confirm remaining stamps have capacity for the extra share (dashboard: utilisation, headroom).
3. Disable the origin (pipeline job or script):
   `az afd origin update ... --origin-name <stamp> --enabled-state Disabled`
4. Watch requests per origin until the stamp receives none (expect configuration propagation delay).
5. Record the action in the incident timeline.
6. After repair: enable at low weight, ramp as in a release, then reconcile IaC.

## B. All stamps Unhealthy

1. Front Door is routing round robin to all origins. Check global dependencies first (identity,
   global database, DNS, certificates, the router itself).
2. Declare a major incident; follow the incident process.
3. Do not disable all origins.

## C. Front Door unavailable (redundant routing only)

Decision rule: <external monitoring signal and threshold> confirmed from <n> locations for
<duration>, or incident manager decision.

1. Confirm the alternative path is healthy (inner profile endpoints, Application Gateway health,
   WAF policy attached).
2. Confirm alternative path capacity (scale out Application Gateways if not autoscaling).
3. Disable the Front Door endpoint in the outer Traffic Manager profile:
   `az network traffic-manager endpoint update ... --endpoint-status Disabled`
4. Monitor traffic arriving on Application Gateways and errors per flow; remember DNS caches delay
   the shift.
5. Communicate status per the communication plan.

## D. Return to normal

1. Confirm Front Door health from external monitoring and Azure status.
2. Re-enable the Front Door endpoint; watch traffic move back.
3. Keep the alternative path scaled until traffic has moved.
4. Post-incident review: detection time, switch time, errors during switch, WAF differences seen.

## Measurements to record

| Measure | Value |
|---------|-------|
| Time from first signal to decision | |
| Time from decision to action complete | |
| Time until traffic fully shifted | |
| Errors during the shift | |
