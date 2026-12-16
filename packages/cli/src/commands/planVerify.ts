import { join } from "node:path";

import { InputError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { parsePlan, serializePlan } from "../domain/plan/parse.js";
import type { PlanProof } from "../domain/plan/types.js";
import type { SkillRepository } from "../domain/skills/index.js";
import type { ProcessRunner } from "../infrastructure/process/NodeProcessRunner.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";
import { PROOF_DIR, planFingerprint, repoRoot, resolvePlanPath, runPlanContract, sha256 } from "./planSupport.js";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TIMEOUT_MS = 120_000;

interface VerificationRun {
  id: string;
  proofId: string;
  method: "command" | "review";
  passed: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  review: boolean;
}

function excerpt(text: string): string {
  return text.length <= 2000 ? text : `${text.slice(0, 2000)}\n… [truncated]`;
}

export class PlanVerifyCommand implements Command {
  readonly path = ["plan", "verify"] as const;
  readonly summary = "Run command verifications, record proof artifacts and re-check the plan contract.";
  readonly usage = "wa plan verify <plan> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(
    private readonly repository: SkillRepository,
    private readonly git: GitRepository,
    private readonly runner: ProcessRunner,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const root = await repoRoot(this.git, execution.cwd, execution.signal);
    const planPath = resolvePlanPath(root, options.requirePositional(0, "<plan>"));
    if (!(await execution.files.exists(planPath))) {
      throw new InputError("plan-missing", `Plan file not found: ${planPath}`, "Run wa plan init <id> or pass a plan path.");
    }
    const plan = parsePlan(await execution.files.readText(planPath), planPath);
    const runs: VerificationRun[] = [];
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
        const result = await this.runner.run({
          command: command[0],
          args: command.slice(1),
          cwd: root,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
          signal: execution.signal,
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

    const fingerprint = await planFingerprint(this.repository, this.runner, execution, root, planPath);
    const existing = new Map(plan.proofs.map((proof) => [proof.id, proof]));
    for (const run of runs) {
      if (run.review) continue;
      const verification = plan.verifications.find((item) => item.id === run.id);
      if (verification === undefined) continue;
      const artifactRel = existing.get(run.proofId)?.artifact
        ?? join(PROOF_DIR, plan.id, `${run.proofId}.json`).replace(/\\/g, "/");
      const artifactPath = join(root, artifactRel);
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
        stdout_sha256: sha256(run.stdout),
        stderr_sha256: sha256(run.stderr),
        stdout_excerpt: excerpt(run.stdout),
        stderr_excerpt: excerpt(run.stderr),
      };
      const content = `${JSON.stringify(artifact, null, 2)}\n`;
      await execution.files.writeTextAtomic(artifactPath, content);
      existing.set(run.proofId, {
        id: run.proofId,
        kind: "command",
        artifact: artifactRel,
        result: run.passed ? "pass" : "fail",
        observed: `exit ${run.exitCode}; stdout sha256 ${artifact.stdout_sha256}`,
        fingerprint,
        artifact_sha256: sha256(content),
      });
    }
    const orderedProofs: PlanProof[] = plan.proofs.map((proof) => existing.get(proof.id) ?? proof);
    for (const run of runs) {
      if (!orderedProofs.some((proof) => proof.id === run.proofId)) {
        const updated = existing.get(run.proofId);
        if (updated !== undefined) orderedProofs.push(updated);
      }
    }
    await execution.files.writeTextAtomic(planPath, serializePlan(plan, "verifying", orderedProofs));

    const checkResult = await runPlanContract(this.repository, this.runner, execution, root,
      ["--root", root, "--json", planPath]);
    let checkPayload: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(checkResult.stdout);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        checkPayload = parsed as Record<string, unknown>;
      }
    } catch {
      checkPayload = null;
    }
    const ok = checkResult.exitCode === 0;
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        tool: "plan-verify",
        ok,
        plan: plan.id,
        status: "verifying",
        fingerprint,
        verifications: runs.map((run) => ({
          id: run.id, proof: run.proofId, method: run.method, passed: run.passed,
          exit_code: run.exitCode, review: run.review,
        })),
        check: checkPayload,
      });
    } else {
      for (const run of runs) {
        execution.output.writeLine(`${run.review ? "REVIEW" : run.passed ? "PASS" : "FAIL"} ${run.id} (${run.proofId})`);
      }
      const findings = Array.isArray(checkPayload?.findings) ? checkPayload.findings : [];
      for (const finding of findings) {
        if (typeof finding !== "object" || finding === null) continue;
        const item = finding as Record<string, unknown>;
        execution.output.writeLine(`[FAIL] ${String(item.rule)}: ${String(item.locator)}: ${String(item.message)}`);
      }
      execution.output.writeLine(ok ? `PASS: plan ${plan.id} contract verified` : `FAIL: plan ${plan.id} contract check failed`);
    }
    if (checkResult.exitCode > 2) throw new InputError("plan-check-failed", `plan-contract exited ${checkResult.exitCode}`);
    return checkResult.exitCode;
  }
}
