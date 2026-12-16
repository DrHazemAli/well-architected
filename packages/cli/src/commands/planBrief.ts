import { parseOptions, type FlagSpec } from "../core/options.js";
import { planBriefJson, renderPlanBrief } from "../domain/plan/brief.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";
import { readPlan, repoRoot, resolvePlanPath } from "./planSupport.js";

export class PlanBriefCommand implements Command {
  readonly path = ["plan", "brief"] as const;
  readonly summary = "Print the task-scoped contract packet for a plan.";
  readonly usage = "wa plan brief <plan> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly git: GitRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const root = await repoRoot(this.git, execution.cwd, execution.signal);
    const planPath = resolvePlanPath(root, options.requirePositional(0, "<plan>"));
    const plan = await readPlan(execution.files, planPath);
    if (options.boolean("json")) execution.output.json(planBriefJson(plan));
    else execution.output.write(renderPlanBrief(plan));
    return 0;
  }
}
