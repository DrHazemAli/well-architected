import { parseOptions, type FlagSpec } from "./options.js";
import { verifyPlan } from "@well-architected/core";
import type { GitRepository } from "@well-architected/core";
import type { ProcessRunner } from "@well-architected/core";
import type { SkillRepository } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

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
    const result = await verifyPlan({
      cwd: execution.cwd,
      planArg: options.requirePositional(0, "<plan>"),
      repository: this.repository,
      git: this.git,
      runner: this.runner,
      files: execution.files,
      env: execution.env,
      signal: execution.signal,
    });

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        tool: "plan-verify",
        ok: result.ok,
        plan: result.planId,
        status: result.status,
        fingerprint: result.fingerprint,
        verifications: result.verifications.map((run) => ({
          id: run.id, proof: run.proofId, method: run.method, passed: run.passed,
          exit_code: run.exitCode, review: run.review,
        })),
        check: result.checkPayload,
      });
    } else {
      for (const run of result.verifications) {
        execution.output.writeLine(`${run.review ? "REVIEW" : run.passed ? "PASS" : "FAIL"} ${run.id} (${run.proofId})`);
      }
      const findings = Array.isArray(result.checkPayload?.findings) ? result.checkPayload.findings : [];
      for (const finding of findings) {
        if (typeof finding !== "object" || finding === null) continue;
        const item = finding as Record<string, unknown>;
        execution.output.writeLine(`[FAIL] ${String(item.rule)}: ${String(item.locator)}: ${String(item.message)}`);
      }
      execution.output.writeLine(result.ok ? `PASS: plan ${result.planId} contract verified` : `FAIL: plan ${result.planId} contract check failed`);
    }
    return result.exitCode;
  }
}
