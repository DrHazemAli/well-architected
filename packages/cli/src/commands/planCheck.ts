import { parseOptions, type FlagSpec } from "./options.js";
import {
  InputError,
  UsageError,
  changedPlanFiles,
  planContractScript,
  resolvePlanPath,
  resolveRepoRootOrCwd,
  runPlanContract,
} from "@well-architected/core";
import type { SkillRepository } from "@well-architected/core";
import type { ProcessRunner } from "@well-architected/core";
import type { GitRepository } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

export class PlanCheckCommand implements Command {
  readonly path = ["plan", "check"] as const;
  readonly summary = "Run the deterministic plan-contract check against the project.";
  readonly usage = "wa plan check <plan> [--base REF] [--changed-file PATH]... [--all] [--fingerprint] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "base", type: "string", description: "Base revision for branch changed-file scope", valueName: "ref" },
    { name: "changed-file", type: "list", description: "Changed file to validate (repeatable; defaults to Git status)", valueName: "path" },
    { name: "all", type: "boolean", description: "Check every plan under .well-architected/plans" },
    { name: "fingerprint", type: "boolean", description: "Print the canonical plan fingerprint" },
  ];

  constructor(
    private readonly repository: SkillRepository,
    private readonly git: GitRepository,
    private readonly runner: ProcessRunner,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: true, maxPositionals: 1 });
    const all = options.boolean("all");
    const fingerprintMode = options.boolean("fingerprint");
    if (fingerprintMode && all) throw new UsageError("--fingerprint needs one plan, not --all");
    if (!all && !fingerprintMode && options.positionals.length === 0) {
      throw new UsageError("Provide a plan id/file or --all.", "Run wa plan check <plan>.");
    }
    const root = await resolveRepoRootOrCwd(this.git, execution.cwd, execution.signal);
    if (fingerprintMode) {
      if (options.positionals.length !== 1) throw new UsageError("--fingerprint needs one plan");
      const planPath = resolvePlanPath(root, options.requirePositional(0, "<plan>"));
      const result = await runPlanContract({
        repository: this.repository,
        runner: this.runner,
        files: execution.files,
        env: execution.env,
        root,
        args: ["--fingerprint", "--root", root, ...(options.boolean("json") ? ["--json"] : []), planPath],
        signal: execution.signal,
      });
      if (result.stdout !== "") execution.output.write(result.stdout);
      if (result.stderr !== "") execution.output.stderr.write(result.stderr);
      return result.exitCode;
    }
    const changed = options.list("changed-file").length > 0
      ? options.list("changed-file")
      : await changedPlanFiles(this.git, root, options.string("base"), execution.signal);
    const args: string[] = ["--root", root];
    for (const path of changed) args.push("--changed-file", path);
    if (all) {
      if (options.positionals.length > 0) throw new UsageError("--all cannot be combined with a plan argument");
      args.push("--all");
    } else {
      args.push(resolvePlanPath(root, options.requirePositional(0, "<plan>")));
    }
    if (options.boolean("json")) args.push("--json");
    const script = await planContractScript(this.repository, execution.files);
    const result = await runPlanContract({
      repository: this.repository,
      runner: this.runner,
      files: execution.files,
      env: execution.env,
      root,
      args,
      signal: execution.signal,
      scriptOverride: script,
    });
    if (result.stdout !== "") execution.output.write(result.stdout);
    if (result.stderr !== "") execution.output.stderr.write(result.stderr);
    if (result.exitCode > 2) {
      throw new InputError("plan-check-failed", `plan-contract exited ${result.exitCode}`);
    }
    return result.exitCode;
  }
}
