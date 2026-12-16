import { parseOptions, type FlagSpec } from "./options.js";
import { planBriefJson, readPlanFile, renderPlanBrief, resolvePlanPath, resolveRepoRootOrCwd } from "@well-architected/core";
import type { GitRepository } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

export class PlanBriefCommand implements Command {
  readonly path = ["plan", "brief"] as const;
  readonly summary = "Print the task-scoped contract packet for a plan.";
  readonly usage = "wa plan brief <plan> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly git: GitRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const root = await resolveRepoRootOrCwd(this.git, execution.cwd, execution.signal);
    const planPath = resolvePlanPath(root, options.requirePositional(0, "<plan>"));
    const plan = await readPlanFile(execution.files, planPath);
    if (options.boolean("json")) execution.output.json(planBriefJson(plan));
    else execution.output.write(renderPlanBrief(plan));
    return 0;
  }
}
