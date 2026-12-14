#!/usr/bin/env python3
"""Lint Kubernetes Deployment, StatefulSet and CronJob manifests for reliability and pod security.

Usage:
    python3 scripts/k8s_lint.py MANIFEST.yaml [MANIFEST.yaml ...] [--profile restricted|baseline] [--json]

Input: one or more YAML files, each possibly with several documents (---). Deployment, StatefulSet,
CronJob and PodDisruptionBudget objects are read; other kinds are counted and ignored. A `kind: List`
with `items` is expanded. The tool reads files only; it never contacts a cluster.

Rules per workload (FAIL makes the exit code 1; WARN does not). "Containers" means containers and
initContainers unless stated otherwise.

  Resources
  FAIL requests        a container has no resources.requests.cpu or resources.requests.memory.
  WARN memory-limit    a container has no resources.limits.memory.
  Probes (containers of Deployments and StatefulSets, not initContainers or CronJobs)
  FAIL readiness       no readinessProbe: the Pod receives traffic as soon as it starts.
  WARN liveness        no livenessProbe (add one only if it detects a state a restart fixes, such as a deadlock).
  WARN probe-identical livenessProbe equals readinessProbe in every field: a dependency outage that
                       fails readiness also restarts the container. The docs suggest the same endpoint
                       with a higher failureThreshold for liveness, or a readiness-specific endpoint.
  Images
  FAIL image-tag       an image has no tag and no digest, or the tag is "latest" (Kubernetes assumes
                       latest when no tag is given; avoid it in production).
  Pod security (Pod Security Standards)
  FAIL privileged      securityContext.privileged: true (Baseline).
  FAIL run-as-root     runAsUser: 0 at pod or container level (Restricted).
  FAIL run-as-non-root runAsNonRoot is not true for every container (pod level true, or each container
                       true) (Restricted).
  FAIL privilege-escalation  allowPrivilegeEscalation is not false on a container (Restricted).
  FAIL capabilities    capabilities.drop does not contain ALL, or capabilities.add holds anything but
                       NET_BIND_SERVICE (Restricted).
  FAIL seccomp         seccompProfile.type is not RuntimeDefault or Localhost at pod level or on every
                       container (Restricted).
  With --profile baseline, the Restricted-only rules above are reported as WARN.
  Availability (Deployments and StatefulSets)
  WARN single-replica  spec.replicas is 1 or unset (the default is 1).
  FAIL no-pdb          replicas >= 2 and no PodDisruptionBudget in the same files selects the pods.
  WARN pdb-blocks-drain a matching PDB allows zero voluntary evictions (maxUnavailable 0 or 0%, or
                       minAvailable 100% or >= replicas): a node drain never completes.
  WARN no-spread       replicas >= 2 without topologySpreadConstraints or podAntiAffinity (a cluster may
                       set default spread constraints; check before relying on them).
  WARN grace-period    terminationGracePeriodSeconds unset (default 30 s) while a preStop hook exists;
                       the hook and shutdown share that budget.
  FAIL grace-zero      terminationGracePeriodSeconds: 0 (no graceful shutdown; preStop hooks are skipped).
  CronJob
  WARN cronjob-concurrency  concurrencyPolicy unset (default Allow: runs may overlap).
  WARN cronjob-timezone     timeZone unset (the kube-controller-manager's local zone applies).

PDB matching: same namespace (unset counts as the same unset namespace), and spec.selector
matchLabels and matchExpressions (In, NotIn, Exists, DoesNotExist) match the pod template labels.
A PDB without an explicit selector is not counted as matching; write one.

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input (unreadable file, invalid YAML, a
workload without a pod template, no supported workload found). Standard library plus PyYAML.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "k8s-lint"
WORKLOADS = ("Deployment", "StatefulSet", "CronJob")
RESTRICTED_RULES = {"run-as-non-root", "run-as-root", "privilege-escalation", "capabilities", "seccomp"}


class InputProblem(Exception):
    pass


def load_documents(paths: list[Path]) -> list[tuple[str, dict]]:
    try:
        import yaml  # PyYAML
    except ImportError as exc:
        raise InputProblem("PyYAML is required: pip install pyyaml") from exc
    docs = []
    for path in paths:
        try:
            text = path.read_text(encoding="utf-8")
        except OSError as exc:
            raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
        try:
            loaded = list(yaml.safe_load_all(text))
        except yaml.YAMLError as exc:
            raise InputProblem(f"{path} is not valid YAML: {exc}") from exc
        for doc in loaded:
            if doc is None:
                continue
            if not isinstance(doc, dict):
                raise InputProblem(f"{path}: every document must be a mapping")
            items = doc.get("items") if doc.get("kind") == "List" else [doc]
            for item in items or []:
                if isinstance(item, dict):
                    docs.append((str(path), item))
    return docs


def pod_template(doc: dict) -> dict:
    spec = doc.get("spec") or {}
    if doc["kind"] == "CronJob":
        spec = ((spec.get("jobTemplate") or {}).get("spec") or {})
    template = spec.get("template")
    if not isinstance(template, dict) or not isinstance(template.get("spec"), dict):
        raise InputProblem(f"{doc['kind']}/{doc.get('metadata', {}).get('name', '?')}: no pod template (spec.template.spec)")
    return template


def selector_matches(selector: dict, labels: dict) -> bool:
    if not isinstance(selector, dict) or not selector:
        return False  # a PDB without an explicit selector is not counted; write one
    for key, value in (selector.get("matchLabels") or {}).items():
        if labels.get(key) != value:
            return False
    for expr in selector.get("matchExpressions") or []:
        key, op, values = expr.get("key"), expr.get("operator"), expr.get("values") or []
        if op == "In" and labels.get(key) not in values:
            return False
        if op == "NotIn" and key in labels and labels[key] in values:
            return False
        if op == "Exists" and key not in labels:
            return False
        if op == "DoesNotExist" and key in labels:
            return False
    return True


def image_problem(image: str) -> str | None:
    if "@" in image:  # pinned by digest
        return None
    last = image.rsplit("/", 1)[-1]
    if ":" not in last:
        return "has no tag (Kubernetes assumes latest)"
    if last.rsplit(":", 1)[1] == "latest":
        return "uses the latest tag"
    return None


def blocks_all_evictions(pspec: dict, replicas: int) -> bool:
    """The documented zero-eviction cases: maxUnavailable 0 or 0%, minAvailable 100% or >= replicas."""
    max_un, min_av = pspec.get("maxUnavailable"), pspec.get("minAvailable")
    if max_un in (0, "0%"):
        return True
    if min_av == "100%":
        return True
    return isinstance(min_av, int) and not isinstance(min_av, bool) and min_av >= replicas


def lint(docs: list[tuple[str, dict]], profile: str) -> dict:
    findings: list[dict] = []
    workloads = []
    ignored: dict[str, int] = {}
    pdbs = [d for _, d in docs if d.get("kind") == "PodDisruptionBudget"]

    for source, doc in docs:
        kind = doc.get("kind")
        if kind not in WORKLOADS:
            if kind != "PodDisruptionBudget":
                ignored[str(kind)] = ignored.get(str(kind), 0) + 1
            continue
        meta = doc.get("metadata") or {}
        name = f"{kind}/{meta.get('name', '?')}"
        namespace = meta.get("namespace")
        template = pod_template(doc)
        pod = template["spec"]
        labels = (template.get("metadata") or {}).get("labels") or {}

        def add(severity: str, rule: str, where: str, message: str) -> None:
            if profile == "baseline" and rule in RESTRICTED_RULES and severity == "FAIL":
                severity = "WARN"
            findings.append({"severity": severity, "rule": rule, "workload": name, "where": where, "message": message})

        containers = [("container", c) for c in pod.get("containers") or []]
        inits = [("initContainer", c) for c in pod.get("initContainers") or []]
        if not containers:
            raise InputProblem(f"{name}: pod template has no containers")
        pod_sc = pod.get("securityContext") or {}
        pod_non_root = pod_sc.get("runAsNonRoot") is True
        pod_seccomp = (pod_sc.get("seccompProfile") or {}).get("type") in ("RuntimeDefault", "Localhost")
        if pod_sc.get("runAsUser") == 0:
            add("FAIL", "run-as-root", "pod", "securityContext.runAsUser is 0")
        has_prestop = False

        for role, c in containers + inits:
            where = f"{role} {c.get('name', '?')}"
            res = c.get("resources") or {}
            requests, limits = res.get("requests") or {}, res.get("limits") or {}
            missing = [r for r in ("cpu", "memory") if r not in requests]
            if missing:
                add("FAIL", "requests", where, f"no resources.requests.{' or '.join(missing)}; the scheduler cannot place it reliably")
            if "memory" not in limits:
                add("WARN", "memory-limit", where, "no resources.limits.memory")
            image = c.get("image")
            if not isinstance(image, str) or not image:
                raise InputProblem(f"{name}: {where} has no image")
            problem = image_problem(image)
            if problem:
                add("FAIL", "image-tag", where, f"image {image} {problem}; pin a version tag or a digest")
            sc = c.get("securityContext") or {}
            if sc.get("privileged") is True:
                add("FAIL", "privileged", where, "securityContext.privileged is true")
            if sc.get("runAsUser") == 0:
                add("FAIL", "run-as-root", where, "securityContext.runAsUser is 0")
            if sc.get("runAsNonRoot") is False or (not pod_non_root and sc.get("runAsNonRoot") is not True):
                add("FAIL", "run-as-non-root", where, "runAsNonRoot is not true (set it at pod or container level)")
            if sc.get("allowPrivilegeEscalation") is not False:
                state = "true" if sc.get("allowPrivilegeEscalation") is True else "unset"
                add("FAIL", "privilege-escalation", where, f"allowPrivilegeEscalation is {state}; set it to false")
            caps = sc.get("capabilities") or {}
            if "ALL" not in (caps.get("drop") or []):
                add("FAIL", "capabilities", where, "capabilities.drop does not include ALL")
            extra = sorted(set(caps.get("add") or []) - {"NET_BIND_SERVICE"})
            if extra:
                add("FAIL", "capabilities", where, f"capabilities.add includes {', '.join(extra)}")
            seccomp = (sc.get("seccompProfile") or {}).get("type")
            if seccomp is not None and seccomp not in ("RuntimeDefault", "Localhost"):
                add("FAIL", "seccomp", where, f"seccompProfile.type is {seccomp}")
            elif seccomp is None and not pod_seccomp:
                add("FAIL", "seccomp", where, "no seccompProfile (RuntimeDefault or Localhost) at pod or container level")
            if ((c.get("lifecycle") or {}).get("preStop")) is not None:
                has_prestop = True
            if role == "container" and kind != "CronJob":
                ready, live = c.get("readinessProbe"), c.get("livenessProbe")
                if not ready:
                    add("FAIL", "readiness", where, "no readinessProbe; traffic arrives before the app is ready")
                if not live:
                    add("WARN", "liveness", where, "no livenessProbe; add one only for states a restart fixes")
                if ready and live and ready == live:
                    add("WARN", "probe-identical", where, "livenessProbe is identical to readinessProbe; use a higher "
                        "failureThreshold for liveness or a readiness-specific check")

        grace = pod.get("terminationGracePeriodSeconds")
        if grace == 0:
            add("FAIL", "grace-zero", "pod", "terminationGracePeriodSeconds is 0: no graceful shutdown, preStop hooks skipped")
        elif grace is None and has_prestop:
            add("WARN", "grace-period", "pod", "preStop hook with the default 30 s grace period; set "
                "terminationGracePeriodSeconds to cover the hook plus shutdown")

        replicas = None
        if kind in ("Deployment", "StatefulSet"):
            replicas = (doc.get("spec") or {}).get("replicas", 1)
            if isinstance(replicas, bool) or not isinstance(replicas, int) or replicas < 0:
                raise InputProblem(f"{name}: spec.replicas must be a non-negative integer")
            if replicas <= 1:
                add("WARN", "single-replica", "spec", f"replicas is {replicas}: any restart, drain or rollout of the pod is downtime")
            else:
                matching = [p for p in pdbs if (p.get("metadata") or {}).get("namespace") == namespace
                            and selector_matches((p.get("spec") or {}).get("selector"), labels)]
                if not matching:
                    add("FAIL", "no-pdb", "spec", f"{replicas} replicas and no PodDisruptionBudget selects them; a drain may "
                        "evict them all at once")
                for p in matching:
                    pspec = p.get("spec") or {}
                    pname = (p.get("metadata") or {}).get("name", "?")
                    if blocks_all_evictions(pspec, replicas):
                        add("WARN", "pdb-blocks-drain", "spec", f"PodDisruptionBudget/{pname} allows zero voluntary "
                            "evictions; node drains never complete")
                affinity = (pod.get("affinity") or {}).get("podAntiAffinity")
                if not pod.get("topologySpreadConstraints") and not affinity:
                    add("WARN", "no-spread", "spec", "no topologySpreadConstraints or podAntiAffinity; replicas may share "
                        "a node or zone (unless cluster defaults apply)")
        if kind == "CronJob":
            cspec = doc.get("spec") or {}
            if "concurrencyPolicy" not in cspec:
                add("WARN", "cronjob-concurrency", "spec", "concurrencyPolicy unset: default Allow lets runs overlap")
            if "timeZone" not in cspec:
                add("WARN", "cronjob-timezone", "spec", "timeZone unset: the controller manager's local zone applies")
        workloads.append({"workload": name, "namespace": namespace, "source": source, "replicas": replicas})

    if not workloads:
        raise InputProblem("no Deployment, StatefulSet or CronJob found")
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (f["workload"], order[f["severity"]], f["rule"], f["where"], f["message"]))
    workloads.sort(key=lambda w: (w["workload"], str(w["namespace"])))
    return {"schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
            "profile": profile, "workloads": workloads, "pdbs": len(pdbs),
            "ignored_kinds": dict(sorted(ignored.items())), "findings": findings}


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {len(report['workloads'])} workloads ({report['profile']}): "
             f"{fails} fail, {warns} warn",
             "workloads: " + ", ".join(w["workload"] for w in report["workloads"]) + f"; PDBs: {report['pdbs']}"]
    if report["ignored_kinds"]:
        lines.append("ignored: " + ", ".join(f"{k} x{v}" for k, v in report["ignored_kinds"].items()))
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['workload']}: {f['where']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifests", type=Path, nargs="+", help="YAML manifest files (multi-document allowed)")
    parser.add_argument("--profile", choices=("restricted", "baseline"), default="restricted",
                        help="Pod Security Standards profile to enforce (default restricted)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        report = lint(load_documents(args.manifests), args.profile)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
