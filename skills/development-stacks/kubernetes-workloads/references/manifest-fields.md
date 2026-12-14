# Manifest fields the linter checks

Field paths are relative to the pod template (`spec.template.spec` for Deployments and
StatefulSets, `spec.jobTemplate.spec.template.spec` for CronJobs). "Containers" covers
`containers[*]` and `initContainers[*]`; Kubernetes also has `ephemeralContainers`, which the
Pod Security Standards cover and which do not appear in workload templates.

## Pod Security Standards

| Control | Profile | Field | Allowed |
|---|---|---|---|
| Privileged containers | Baseline | `containers[*].securityContext.privileged` | unset or `false` |
| Privilege escalation | Restricted | `containers[*].securityContext.allowPrivilegeEscalation` | `false` |
| Running as non-root | Restricted | `securityContext.runAsNonRoot`, `containers[*].securityContext.runAsNonRoot` | `true`; container fields may be unset when the pod-level field is `true` |
| Running as non-root user | Restricted | `securityContext.runAsUser`, `containers[*].securityContext.runAsUser` | any non-zero value, or unset |
| Seccomp | Restricted | `securityContext.seccompProfile.type`, `containers[*].securityContext.seccompProfile.type` | `RuntimeDefault` or `Localhost`; `Unconfined` and unset are not allowed |
| Capabilities | Restricted | `containers[*].securityContext.capabilities.drop` / `.add` | `drop` includes `ALL`; `add` unset or only `NET_BIND_SERVICE` |

The profiles contain more controls (host namespaces, host ports, volume types, AppArmor, SELinux,
`/proc` mount, sysctls) that `k8s_lint.py` does not check. Enforce the full profile with Pod
Security Admission on the namespace.

Source: [Pod Security Standards](https://v1-33.docs.kubernetes.io/docs/concepts/security/pod-security-standards/).

## Probes

| Field | Default | Minimum |
|---|---|---|
| `initialDelaySeconds` | 0 | 0 |
| `periodSeconds` | 10 | 1 |
| `timeoutSeconds` | 1 | 1 |
| `successThreshold` | 1 (must be 1 for liveness and startup) | 1 |
| `failureThreshold` | 3 | 1 |

- If a container has no probe of a kind, the kubelet treats that probe's result as success.
- A failing readiness probe removes the Pod's IP from the EndpointSlices of matching Services.
- No liveness or readiness probe runs until a configured startup probe succeeds.
- If a container usually starts in more than `initialDelaySeconds + failureThreshold × periodSeconds`,
  the docs recommend a startup probe on the same endpoint as the liveness probe.

Source: [Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/concepts/workloads/pods/probes/).

## Images

- No tag: Kubernetes assumes `latest`.
- `imagePullPolicy` when omitted: `Always` for `:latest` or no tag (without a digest),
  `IfNotPresent` for any other tag or a digest. It is set at creation and not updated if the tag
  changes later.

Source: [Images](https://www.kubernetes.io/docs/concepts/containers/images/).

## Disruption budgets

- `spec.minAvailable` or `spec.maxUnavailable` (only one per PDB), each an integer or a percentage.
- `maxUnavailable: 0` / `0%`, or `minAvailable: 100%` / the replica count, means zero voluntary
  evictions: a drain of a node running such a Pod never completes.
- A budget protects only against voluntary evictions, not node failures.

Source: [Specifying a Disruption Budget](https://kubernetes.io/docs/tasks/run-application/configure-pdb).

## Spread

`topologySpreadConstraints[*]`: `maxSkew` (required, > 0), `topologyKey` (node label, for example
`topology.kubernetes.io/zone`), `whenUnsatisfiable` (`DoNotSchedule`, the default, or
`ScheduleAnyway`), `labelSelector`, and optional `minDomains` (only with `DoNotSchedule`). A
cluster can also define default constraints, which is why a missing constraint is only a warning.

Source: [Pod Topology Spread Constraints](https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints).

## Termination

- `terminationGracePeriodSeconds` defaults to 30.
- Sequence: `preStop` hook (if defined and the grace period is not 0), SIGTERM to the main process,
  SIGKILL to remaining processes when the grace period expires. A `preStop` hook still running at
  expiry gets a one-off 2-second extension.
- Terminating endpoints stay in EndpointSlices with `ready: false`, so load balancers stop sending
  regular traffic to them.

Source: [Termination of Pods](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/).

## CronJob

- `concurrencyPolicy`: `Allow` (default), `Forbid`, `Replace`.
- `timeZone`: a valid time zone name; without it the kube-controller-manager's local zone applies.
  `CRON_TZ` or `TZ` inside `schedule` fails validation.
- `startingDeadlineSeconds`: skip a run that cannot start within this many seconds.

Source: [CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/).
