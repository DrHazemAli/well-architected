import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { InputError } from "../../core/errors.js";
import type {
  PlanDocument, PlanFile, PlanProof, PlanVerification, PlanStatus, LifecycleStage,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new InputError("invalid-plan", `${where} must be a non-empty string`);
  }
  return value.trim();
}

function list(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new InputError("invalid-plan", `${where} must be a list`);
  return value;
}

function map(value: unknown, where: string): Record<string, unknown> {
  if (!isRecord(value)) throw new InputError("invalid-plan", `${where} must be a mapping`);
  return value;
}

function parseProof(value: unknown, index: number): PlanProof {
  const at = `proofs[${index}]`;
  const item = map(value, at);
  const result = stringValue(item.result, `${at}.result`);
  if (result !== "pass" && result !== "fail" && result !== "pending") {
    throw new InputError("invalid-plan", `${at}.result must be pass, fail or pending`);
  }
  return {
    id: stringValue(item.id, `${at}.id`),
    kind: stringValue(item.kind, `${at}.kind`),
    result,
    ...(typeof item.artifact === "string" ? { artifact: item.artifact } : {}),
    ...(typeof item.observed === "string" ? { observed: item.observed } : {}),
    ...(typeof item.owner === "string" ? { owner: item.owner } : {}),
    ...(typeof item.fingerprint === "string" ? { fingerprint: item.fingerprint } : {}),
    ...(typeof item.artifact_sha256 === "string" ? { artifact_sha256: item.artifact_sha256 } : {}),
  };
}

function parseVerification(value: unknown, index: number): PlanVerification {
  const at = `verifications[${index}]`;
  const item = map(value, at);
  const method = stringValue(item.method, `${at}.method`);
  if (method !== "command" && method !== "review") {
    throw new InputError("invalid-plan", `${at}.method must be command or review`);
  }
  const expectRaw = item.expect;
  const expect = isRecord(expectRaw)
    ? {
        exit_code: typeof expectRaw.exit_code === "number" ? expectRaw.exit_code : 0,
        ...(Array.isArray(expectRaw.stdout_contains)
          ? { stdout_contains: expectRaw.stdout_contains.filter((x): x is string => typeof x === "string") }
          : {}),
      }
    : undefined;
  const command = Array.isArray(item.command)
    ? item.command.map((part) => stringValue(part, `${at}.command`))
    : undefined;
  return {
    id: stringValue(item.id, `${at}.id`),
    targets: list(item.targets, `${at}.targets`).map((target, i) => stringValue(target, `${at}.targets[${i}]`)),
    mode: stringValue(item.mode, `${at}.mode`) as PlanVerification["mode"],
    kind: stringValue(item.kind, `${at}.kind`),
    stage: stringValue(item.stage, `${at}.stage`) as LifecycleStage,
    owner: stringValue(item.owner, `${at}.owner`),
    method,
    ...(command === undefined ? {} : { command }),
    ...(expect === undefined ? {} : { expect }),
    proof: stringValue(item.proof, `${at}.proof`),
  };
}

function parseFile(value: unknown, index: number): PlanFile {
  const at = `files[${index}]`;
  const item = map(value, at);
  const change = stringValue(item.change, `${at}.change`);
  if (!["add", "replace", "remove", "keep"].includes(change)) {
    throw new InputError("invalid-plan", `${at}.change is not supported`);
  }
  return {
    path: stringValue(item.path, `${at}.path`),
    change: change as PlanFile["change"],
    reason: stringValue(item.reason, `${at}.reason`),
    ...(typeof item.module === "string" ? { module: item.module } : {}),
  };
}

export function parsePlan(text: string, label = "plan"): PlanDocument {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new InputError("invalid-plan", `${label} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(raw)) throw new InputError("invalid-plan", `${label} must be a YAML mapping`);
  if (raw.schema_version !== 1) throw new InputError("invalid-plan", `${label}.schema_version must be 1`);
  const architecture = map(raw.architecture, "architecture");
  const lifecycle = map(raw.lifecycle, "lifecycle");
  const status = stringValue(raw.status, "status");
  if (!["planned", "implementing", "verifying", "closed"].includes(status)) {
    throw new InputError("invalid-plan", "status is not supported");
  }
  const files = list(raw.files, "files").map(parseFile);
  const verifications = list(raw.verifications, "verifications").map(parseVerification);
  const proofs = Array.isArray(raw.proofs) ? raw.proofs.map(parseProof) : [];
  const architectureClean = {
    style: stringValue(architecture.style, "architecture.style"),
    ...(typeof architecture.project_config === "string" ? { project_config: architecture.project_config } : {}),
    ...(Array.isArray(architecture.manifests) ? { manifests: architecture.manifests as Array<{ kind: string; path: string }> } : {}),
    decisions: list(architecture.decisions, "architecture.decisions") as PlanDocument["architecture"]["decisions"],
    boundaries: list(architecture.boundaries, "architecture.boundaries") as PlanDocument["architecture"]["boundaries"],
    ...(Array.isArray(architecture.exemptions) ? { exemptions: architecture.exemptions } : {}),
  };
  return {
    schema_version: 1,
    id: stringValue(raw.id, "id"),
    status: status as PlanStatus,
    objective: stringValue(raw.objective, "objective"),
    definition_of_done: list(raw.definition_of_done, "definition_of_done").map((v, i) => stringValue(v, `definition_of_done[${i}]`)),
    out_of_scope: list(raw.out_of_scope, "out_of_scope").map((v, i) => stringValue(v, `out_of_scope[${i}]`)),
    architecture: architectureClean,
    lifecycle: {
      ...(typeof lifecycle.manifest === "string" ? { manifest: lifecycle.manifest } : {}),
      stage: stringValue(lifecycle.stage, "lifecycle.stage") as LifecycleStage,
      gates: list(lifecycle.gates, "lifecycle.gates") as PlanDocument["lifecycle"]["gates"],
      evidence: map(lifecycle.evidence, "lifecycle.evidence") as Record<string, string>,
      ...(isRecord(lifecycle.notes) ? { notes: lifecycle.notes as Record<string, string> } : {}),
      ...(isRecord(lifecycle.retirement)
        ? { retirement: lifecycle.retirement as { plan: string; owner?: string; reason?: string } }
        : {}),
    },
    hard_constraints: list(raw.hard_constraints, "hard_constraints") as PlanDocument["hard_constraints"],
    requirements: list(raw.requirements, "requirements") as PlanDocument["requirements"],
    verifications,
    files,
    proofs,
    raw,
  };
}

export function serializePlan(plan: PlanDocument, status: PlanStatus, proofs: PlanProof[]): string {
  const document = {
    ...plan.raw,
    status,
    proofs: proofs.map((proof) => ({
      id: proof.id,
      kind: proof.kind,
      ...(proof.artifact === undefined ? {} : { artifact: proof.artifact }),
      result: proof.result,
      ...(proof.observed === undefined ? {} : { observed: proof.observed }),
      ...(proof.owner === undefined ? {} : { owner: proof.owner }),
      ...(proof.fingerprint === undefined ? {} : { fingerprint: proof.fingerprint }),
      ...(proof.artifact_sha256 === undefined ? {} : { artifact_sha256: proof.artifact_sha256 }),
    })),
  };
  return stringifyYaml(document);
}

export function parseGuardConfigYaml(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    throw new InputError("invalid-plan-guard-config", `guard config is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed)) throw new InputError("invalid-plan-guard-config", "guard config must be a mapping");
  return parsed;
}
