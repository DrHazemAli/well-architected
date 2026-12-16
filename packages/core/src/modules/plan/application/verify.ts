import { InputError } from "../../../kernel/errors.js";
import type { Environment } from "../../../platform/environment.js";
import type { FileStore } from "../../../kernel/files.js";
import { joinPath } from "../../../kernel/paths.js";
import { sha256Hex } from "../../../kernel/hash.js";
import type { GitRepository } from "../../../platform/git.js";
import { resolveRepoRootOrCwd } from "../../../platform/git.js";
import type { ProcessRunner } from "../../../platform/process.js";
import type { SkillRepository } from "../../skills/api/index.js";
import { serializePlan } from "../domain/parse.js";
import type { PlanProof } from "../domain/types.js";
import { PROOF_DIR, readPlanFile, resolvePlanPath } from "./files.js";
import { planFingerprint, runPlanContract } from "./contract.js";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TIMEOUT_MS = 120_000;

export interface PlanVerificationRun {
  id: string;
  proofId: string;
  method: "command" | "review";
  passed: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  review: boolean;
}

export interface VerifyPlanOptions {
  cwd: string;
  planArg: string;
  repository: SkillRepository;
  git: GitRepository;
  runner: ProcessRunner;
  files: FileStore;
  env: Environment;
  signal?: AbortSignal;
}

export interface VerifyPlanResult {
  ok: boolean;
  planId: string;
  status: "verifying";
  fingerprint: string;
  verifications: PlanVerificationRun[];
  checkPayload: Record<string, unknown> | null;
  exitCode: number;
}

function excerpt(text: string): string {
  return text.length <= 2000 ? text : `${text.slice(0, 2000)}\n… [truncated]`;
}

/** Run command verifications, persist proofs and re-check a checked plan. */
export async function verifyPlan(options: VerifyPlanOptions): Promise<VerifyPlanResult> {
  const root = await resolveRepoRootOrCwd(options.git, options.cwd, options.signal);
  const planPath = resolvePlanPath(root, options.planArg);
  const plan = await readPlanFile(options.files, planPath);
  const runs: PlanVerificationRun[] = [];
  for (const verification of plan.verifications) {
    if (!SAFE_ID.test(verification.proof)) {
      throw new InputError("invalid-plan", `verification ${verification.id} has an unsafe proof id: ${verification.proof}`);
    }
    if (verification.method === "review") {
      if (!plan.proofs.some((proof) => proof.id === verification.proof)) {
        throw new InputError("plan-review-proof-missing", `Review verification ${verification.id} needs proof ${verification.proof}`);
      }
      runs.push({
        id: verification.id, proofId: verification.proof, method: "review", passed: true,
        exitCode: 0, stdout: "", stderr: "", review: true,
      });
      continue;
    }
    const command = verification.command;
    if (command === undefined || command.length === 0 || command[0] === undefined) {
      throw new InputError("invalid-plan", `verification ${verification.id} has no command`);
    }
    let exitCode = 127;
    let stdout = "";
    let stderr = "";
    try {
      const result = await options.runner.run({
        command: command[0],
        args: command.slice(1),
        cwd: root,
        envOverrides: { PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        timeoutMs: TIMEOUT_MS,
      });
      exitCode = result.exitCode;
      stdout = result.stdout;
      stderr = result.stderr;
    } catch (error) {
      stderr = error instanceof Error ? error.message : String(error);
    }
    const expect = verification.expect ?? { exit_code: 0 };
    const stdoutOk = (expect.stdout_contains ?? []).every((needle) => stdout.includes(needle));
    runs.push({
      id: verification.id,
      proofId: verification.proof,
      method: "command",
      passed: exitCode === expect.exit_code && stdoutOk,
      exitCode,
      stdout,
      stderr,
      review: false,
    });
  }

  const fingerprint = await planFingerprint({
    repository: options.repository,
    runner: options.runner,
    files: options.files,
    env: options.env,
    root,
    planPath,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const existing = new Map(plan.proofs.map((proof) => [proof.id, proof]));
  for (const run of runs) {
    if (run.review) continue;
    const verification = plan.verifications.find((item) => item.id === run.id);
    if (verification === undefined) continue;
    const artifactRel = existing.get(run.proofId)?.artifact
      ?? joinPath(PROOF_DIR, plan.id, `${run.proofId}.json`);
    const normalizedArtifactRel = artifactRel.replaceAll("\\", "/");
    const artifactPath = joinPath(root, normalizedArtifactRel);
    const artifact = {
      schema_version: 1,
      plan_id: plan.id,
      verification_id: run.id,
      proof_id: run.proofId,
      command: verification.command ?? [],
      expect: verification.expect ?? { exit_code: 0 },
      exit_code: run.exitCode,
      result: run.passed ? "pass" : "fail",
      fingerprint,
      stdout_sha256: sha256Hex(run.stdout),
      stderr_sha256: sha256Hex(run.stderr),
      stdout_excerpt: excerpt(run.stdout),
      stderr_excerpt: excerpt(run.stderr),
    };
    const content = `${JSON.stringify(artifact, null, 2)}\n`;
    await options.files.writeTextAtomic(artifactPath, content);
    existing.set(run.proofId, {
      id: run.proofId,
      kind: "command",
      artifact: normalizedArtifactRel,
      result: run.passed ? "pass" : "fail",
      observed: `exit ${run.exitCode}; stdout sha256 ${artifact.stdout_sha256}`,
      fingerprint,
      artifact_sha256: sha256Hex(content),
    });
  }
  const orderedProofs: PlanProof[] = plan.proofs.map((proof) => existing.get(proof.id) ?? proof);
  for (const run of runs) {
    if (!orderedProofs.some((proof) => proof.id === run.proofId)) {
      const updated = existing.get(run.proofId);
      if (updated !== undefined) orderedProofs.push(updated);
    }
  }
  await options.files.writeTextAtomic(planPath, serializePlan(plan, "verifying", orderedProofs));

  const checkResult = await runPlanContract({
    repository: options.repository,
    runner: options.runner,
    files: options.files,
    env: options.env,
    root,
    args: ["--root", root, "--json", planPath],
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  let checkPayload: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(checkResult.stdout);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      checkPayload = parsed as Record<string, unknown>;
    }
  } catch {
    checkPayload = null;
  }
  if (checkResult.exitCode > 2) {
    throw new InputError("plan-check-failed", `plan-contract exited ${checkResult.exitCode}`);
  }
  return {
    ok: checkResult.exitCode === 0,
    planId: plan.id,
    status: "verifying",
    fingerprint,
    verifications: runs,
    checkPayload,
    exitCode: checkResult.exitCode,
  };
}
