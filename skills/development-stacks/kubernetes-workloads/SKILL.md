---
name: kubernetes-workloads
description: >-
  Designs and reviews Kubernetes workload manifests for production: resource requests and limits,
  readiness, liveness and startup probes, pinned images, Pod Security Standards (runAsNonRoot,
  allowPrivilegeEscalation, capabilities, seccomp), replicas with PodDisruptionBudgets and
  topology spread, graceful termination, and CronJob settings, with a deterministic linter for
  Deployment, StatefulSet and CronJob YAML. Use when the user writes or reviews a Deployment,
  StatefulSet, CronJob, Helm chart output or kustomize build, asks about probes, PDBs, "latest"
  tags, CrashLoopBackOff from liveness probes, pods evicted during node drains, or pod security.
license: MIT
metadata:
  category: development-stacks
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "kubernetes, deployment, statefulset, cronjob, probes, resources, pod security standards, poddisruptionbudget, topology spread, graceful shutdown, manifests"
---

# Kubernetes Workloads

A manifest that applies cleanly is not yet a production workload. Good workloads tell the
scheduler what they need (requests), cap what they may take (memory limits), tell Kubernetes when
they can take traffic (readiness) and when only a restart helps (liveness), run a pinned image as
a non-root user without extra privileges, survive voluntary disruptions with enough replicas, a
PodDisruptionBudget and spread across failure domains, and shut down gracefully within their
grace period. The linter in this skill checks those properties before the manifest reaches a
cluster.

## When to use

- Writing or reviewing Deployment, StatefulSet or CronJob YAML, or the rendered output of Helm or
  kustomize (`helm template`, `kustomize build`).
- Choosing probes, resource values, replica counts, disruption budgets and spread constraints.
- Diagnosing restarts caused by probes, pods evicted together during node drains, slow rollouts,
  or requests dropped during deploys.
- Bringing workloads up to the Pod Security Standards Restricted profile.

## When not to use

- Choosing a cloud provider or managed Kubernetes service: use `cloud-platforms`.
- Release strategies (blue/green, canary, rollback) across clusters or regions: use
  `zero-downtime-deployment`.
- Cluster platform design (tenancy, golden paths, internal developer platform): use
  `platform-engineering`.
- What a CronJob's job should do about DST, overlap and idempotency: use
  `background-jobs-scheduling`.
- Application configuration and secrets: use `configuration-management`.

## Core principles

1. **Requests are a contract with the scheduler.** Set CPU and memory requests from measured
   usage; set a memory limit so one leak does not take the node's memory. CPU limits throttle and
   are a deliberate choice, not a default.
2. **Readiness gates traffic, liveness restarts.** Readiness failing removes the Pod from Service
   endpoints; liveness failing restarts the container. The docs warn that incorrect liveness
   probes cause cascading failures under load, so liveness checks only the process itself, never
   its dependencies, and tolerates more failures than readiness.
3. **Startup probes protect slow starts.** Liveness and readiness do not run until a startup probe
   succeeds; use one instead of a long `initialDelaySeconds`.
4. **Pin what you run.** Without a tag Kubernetes assumes `latest`, which the docs say to avoid in
   production; a version tag or a digest makes rollouts and rollbacks repeatable.
5. **Least privilege by default.** The Restricted profile requires `runAsNonRoot: true`,
   `allowPrivilegeEscalation: false`, dropping `ALL` capabilities (only `NET_BIND_SERVICE` may be
   added back) and a `RuntimeDefault` or `Localhost` seccomp profile; Baseline already forbids
   `privileged: true`.
6. **Availability needs replicas, budgets and spread.** One replica means every drain is
   downtime. With two or more, a PodDisruptionBudget limits voluntary evictions, and topology
   spread or anti-affinity keeps replicas off the same node or zone.
7. **Shut down inside the grace period.** On deletion the kubelet runs any `preStop` hook, sends
   SIGTERM, and sends SIGKILL when `terminationGracePeriodSeconds` (default 30) runs out. Stop
   taking new work, finish in-flight requests, exit.

## Workflow

1. **Render the manifests** you will apply (`helm template`, `kustomize build`, or the raw YAML)
   into files.
2. **Run the linter:** `python3 scripts/k8s_lint.py rendered/*.yaml` (or
   `wa check run kubernetes-workloads k8s-lint -- rendered/*.yaml`). Pass every file of the
   release together so PodDisruptionBudgets are matched to their workloads.
3. **Set resources** from observed usage under load: requests near typical usage, a memory limit
   above peak, and no CPU limit unless you need hard isolation.
4. **Design probes:** a cheap `/healthz` for liveness (process can make progress), a `/readyz`
   for readiness (dependencies the Pod cannot serve without), a startup probe for slow boots.
5. **Harden the security context** at pod level (`runAsNonRoot`, `seccompProfile`) and container
   level (`allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]`,
   `readOnlyRootFilesystem: true` where the app allows it).
6. **Add availability:** at least two replicas for anything users call, a PDB with
   `maxUnavailable: 1` (or a percentage), and a zone or node spread constraint.
7. **Make shutdown graceful:** handle SIGTERM, add a short `preStop` sleep if your load balancer
   needs time to stop routing, and size `terminationGracePeriodSeconds` to cover both.
8. **Gate CI** on the linter with `--profile restricted` (or `baseline` while migrating), and
   enforce the same profile in the cluster with Pod Security Admission.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The app takes long to start | `startupProbe` with `failureThreshold × periodSeconds` above the worst start time | Liveness and readiness wait for it; no restart loop during boot |
| Readiness depends on a database | Readiness checks it; liveness does not | A database outage should remove Pods from traffic, not restart them all |
| The image is mutable (`latest`, `main`) | A version tag or `@sha256` digest | Repeatable rollouts and rollbacks |
| The workload is stateless and user-facing | 3+ replicas, PDB `maxUnavailable: 1`, zone spread | Survives a node drain and a zone loss |
| A single-instance stateful workload | No PDB and accepted downtime, or `maxUnavailable: 0` plus a manual process | The PDB docs list both; the second blocks drains until someone acts |
| Replicas must not share a node | `podAntiAffinity` required on `kubernetes.io/hostname` | Hard rule; Pods stay Pending if impossible |
| Replicas should spread but may not always | `topologySpreadConstraints` with `whenUnsatisfiable: ScheduleAnyway` | Best effort without blocking scheduling |
| The app needs port 80 | `NET_BIND_SERVICE` only, or listen on 8080 and map the port in the Service | Restricted allows only that capability |

## Examples

### Hardened Deployment (excerpt of `assets/examples/deployment-hardened.yaml`)

```yaml
spec:
  replicas: 3
  template:
    spec:
      terminationGracePeriodSeconds: 45     # preStop sleep (10 s) + drain (up to 30 s)
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
        seccompProfile:
          type: RuntimeDefault
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: orders-api
      containers:
        - name: api
          image: registry.example.com/orders/orders-api:1.8.3
          resources:
            requests: {cpu: 250m, memory: 256Mi}
            limits: {memory: 512Mi}
          readinessProbe: {httpGet: {path: /readyz, port: 8080}, periodSeconds: 5}
          livenessProbe: {httpGet: {path: /healthz, port: 8080}, periodSeconds: 10, failureThreshold: 6}
          startupProbe: {httpGet: {path: /healthz, port: 8080}, periodSeconds: 5, failureThreshold: 24}
          lifecycle:
            preStop: {exec: {command: ["sleep", "10"]}}
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities: {drop: ["ALL"]}
```

The same file holds a `policy/v1` PodDisruptionBudget with `maxUnavailable: 1` and the same
selector.

### Graceful shutdown with separate health and readiness (Go)

```go
var ready atomic.Bool
mux := http.NewServeMux()
mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
mux.HandleFunc("/readyz", func(w http.ResponseWriter, _ *http.Request) {
	if !ready.Load() {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	w.WriteHeader(http.StatusOK)
})
srv := &http.Server{Addr: ":8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second}

ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
defer stop()
go func() {
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}()
ready.Store(true) // after caches are warm and dependencies reachable

<-ctx.Done() // SIGTERM from the kubelet, after any preStop hook has run
ready.Store(false)
shutdownCtx, cancel := context.WithTimeout(context.Background(), 25*time.Second) // < grace period
defer cancel()
_ = srv.Shutdown(shutdownCtx) // stops accepting, waits for in-flight requests
```

Run locally, `curl /readyz` returns 200 and `kill -TERM` makes it log `stopped cleanly` and exit 0.

### Linting a risky manifest

```text
$ python3 scripts/k8s_lint.py assets/examples/deployment-risky.yaml
FAIL: 2 workloads (restricted): 10 fail, 5 warn
workloads: Deployment/web, StatefulSet/ledger-db; PDBs: 1
[FAIL] capabilities: Deployment/web: container web: capabilities.drop does not include ALL
[FAIL] image-tag: Deployment/web: container web: image nginx:latest uses the latest tag; pin a version tag or a digest
[FAIL] no-pdb: Deployment/web: spec: 2 replicas and no PodDisruptionBudget selects them; a drain may evict them all at once
[FAIL] privilege-escalation: Deployment/web: container web: allowPrivilegeEscalation is unset; set it to false
[FAIL] privileged: Deployment/web: container web: securityContext.privileged is true
[FAIL] requests: Deployment/web: container web: no resources.requests.cpu or memory; the scheduler cannot place it reliably
[FAIL] run-as-non-root: Deployment/web: container web: runAsNonRoot is not true (set it at pod or container level)
[FAIL] seccomp: Deployment/web: container web: no seccompProfile (RuntimeDefault or Localhost) at pod or container level
[WARN] memory-limit: Deployment/web: container web: no resources.limits.memory
[WARN] no-spread: Deployment/web: spec: no topologySpreadConstraints or podAntiAffinity; ...
[WARN] probe-identical: Deployment/web: container web: livenessProbe is identical to readinessProbe; ...
[FAIL] grace-zero: StatefulSet/ledger-db: pod: terminationGracePeriodSeconds is 0: no graceful shutdown, preStop hooks skipped
[FAIL] image-tag: StatefulSet/ledger-db: container db: image registry.example.com/platform/ledger-db has no tag (Kubernetes assumes latest); ...
[WARN] liveness: StatefulSet/ledger-db: container db: no livenessProbe; add one only for states a restart fixes
[WARN] pdb-blocks-drain: StatefulSet/ledger-db: spec: PodDisruptionBudget/ledger-db allows zero voluntary evictions; node drains never complete
```

## Patterns and anti-patterns

```text
✅ Do: readiness checks dependencies; liveness checks only the process, with a higher failureThreshold.
❌ Don't: point liveness at /ready that calls the database; a database blip restarts every Pod.

✅ Do: image: registry.example.com/orders/orders-api:1.8.3 (or @sha256:...).
❌ Don't: image: orders-api or orders-api:latest; nodes may run different builds.

✅ Do: runAsNonRoot, allowPrivilegeEscalation: false, drop ALL, RuntimeDefault seccomp.
❌ Don't: privileged: true "to make it work"; it disables most container isolation.

✅ Do: replicas >= 2, a PDB with maxUnavailable: 1, and zone spread.
❌ Don't: minAvailable: 100% "for safety"; drains then never complete.

✅ Do: handle SIGTERM and size terminationGracePeriodSeconds to preStop plus drain time.
❌ Don't: terminationGracePeriodSeconds: 0; in-flight requests are cut and preStop never runs.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `k8s-lint` | `python3 scripts/k8s_lint.py MANIFEST.yaml ... [--profile restricted\|baseline] [--json]` | Each container has CPU and memory requests and a memory limit; Deployment and StatefulSet containers have readiness probes (liveness recommended, not identical); images are pinned; the Restricted (or Baseline) Pod Security Standards fields the tool checks; replicas >= 2 have a matching PDB that allows evictions and a spread rule; grace period and preStop are consistent; CronJobs set concurrencyPolicy and timeZone | That probe endpoints behave as intended; that resource values match real usage; every Pod Security Standards control (host namespaces, volumes, AppArmor and others are not checked); admission policies or cluster-default spread constraints; objects created by operators at runtime |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input. The linter reads YAML only; enforce the
same profile in the cluster with Pod Security Admission and prove rollouts with a staging drain test.

## Checklist

- [ ] `k8s_lint.py --profile restricted` passes on the rendered manifests of the release.
- [ ] Requests come from measured usage; memory limits sit above observed peak.
- [ ] Readiness, liveness and (for slow starts) startup probes are distinct and documented.
- [ ] Images are pinned by version tag or digest.
- [ ] User-facing workloads run 2+ replicas with a PDB that allows at least one eviction and a spread rule.
- [ ] The app handles SIGTERM; the grace period covers preStop plus drain time.
- [ ] CronJobs set `concurrencyPolicy`, `timeZone` and `startingDeadlineSeconds`.

## Sharp edges

- **Liveness on dependencies** — symptom: every Pod restarts during a database incident. Cause:
  the liveness endpoint calls the database. Fix: dependencies belong in readiness only.
- **Probes before startup** — symptom: CrashLoopBackOff on a slow boot. Cause: liveness does not
  wait for readiness. Fix: a startup probe.
- **`imagePullPolicy` frozen at creation** — symptom: changing a tag does not change the pull
  policy. Cause: the default is set when the object is created and not updated later. Fix: set it
  explicitly when it matters.
- **PDBs only cover voluntary disruptions** — symptom: two replicas down after a node failure
  despite a PDB. Cause: a budget only limits evictions. Fix: spread across nodes and zones.
- **Requests without limits on memory** — symptom: one Pod's leak gets other Pods on the node
  evicted or killed. Fix: a memory limit per container.
- **preStop longer than the grace period** — symptom: Pods killed mid-drain. Cause: the hook and
  shutdown share `terminationGracePeriodSeconds` (only a 2-second extension follows). Fix: raise
  the grace period.

## Related skills

- `cloud-platforms` — managed Kubernetes and cloud services around the cluster.
- `zero-downtime-deployment` — rollout strategies that rely on these probes and budgets.
- `platform-engineering` — paved-road templates that ship these defaults.
- `background-jobs-scheduling` — what runs inside CronJobs and workers.
- `configuration-management` — ConfigMaps, Secrets and startup validation.
- `observability-engineering` — metrics and logs the workloads emit.

## Reference files

| File | Read it when |
|---|---|
| [references/manifest-fields.md](references/manifest-fields.md) | You need the exact field paths, allowed values and defaults the linter checks |
| [assets/examples/deployment-hardened.yaml](assets/examples/deployment-hardened.yaml) | You want a passing Deployment and PDB to start from |

## Sources

- [Kubernetes, Pod Security Standards](https://v1-33.docs.kubernetes.io/docs/concepts/security/pod-security-standards/) — Baseline forbids privileged containers; Restricted requires `allowPrivilegeEscalation: false`, `runAsNonRoot: true` (container fields may be unset when the pod sets it), no `runAsUser: 0`, `RuntimeDefault` or `Localhost` seccomp, and dropping `ALL` capabilities with only `NET_BIND_SERVICE` added back.
- [Kubernetes, Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/concepts/workloads/pods/probes/) — what each probe does, liveness does not wait for readiness, the cascading-failure warning, same endpoint with a higher `failureThreshold`, and probe field defaults.
- [Kubernetes, Specifying a Disruption Budget](https://kubernetes.io/docs/tasks/run-application/configure-pdb) — `minAvailable` and `maxUnavailable`, zero voluntary evictions block drains, options for single-instance stateful apps, and budgets protect only against voluntary evictions.
- [Kubernetes, Images](https://www.kubernetes.io/docs/concepts/containers/images/) — no tag means `latest`, avoid `latest` in production, `imagePullPolicy` defaults and digests.
- [Kubernetes, Termination of Pods](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/) — default 30-second grace period, preStop then SIGTERM then SIGKILL, the 2-second extension, and preStop skipped when the grace period is 0.
