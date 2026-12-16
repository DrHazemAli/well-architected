import { join } from "node:path";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { renderTemplate } from "../domain/create/render.js";
import type { TemplateSource } from "../domain/create/types.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";
import { PLAN_CONFIG, PLAN_DIR, repoRoot } from "./planSupport.js";

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class PlanInitCommand implements Command {
  readonly path = ["plan", "init"] as const;
  readonly summary = "Write a checked-plan contract skeleton under .well-architected/plans/.";
  readonly usage = "wa plan init <id> [--objective TEXT] [--force] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "objective", type: "string", description: "Objective written into the starter plan", valueName: "text" },
    { name: "force", type: "boolean", description: "Replace an existing plan file" },
  ];

  constructor(
    private readonly templates: TemplateSource,
    private readonly git: GitRepository,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const id = options.requirePositional(0, "<id>");
    if (!ID_RE.test(id)) throw new UsageError("Plan id must be kebab-case (letters, digits and single hyphens).");
    const root = await repoRoot(this.git, execution.cwd, execution.signal);
    const target = join(root, PLAN_DIR, `${id}.yaml`);
    if (!options.boolean("force") && await execution.files.exists(target)) {
      throw new InputError("plan-exists", `Plan already exists: ${target}`, "Pass --force to replace it.");
    }
    const template = await this.templates.read("documents/plan.yaml.tmpl");
    const content = renderTemplate(template, {
      id,
      objective: options.string("objective")?.trim() || "TBD",
    });
    await execution.files.writeTextAtomic(target, content);
    const guardConfig = join(root, PLAN_CONFIG);
    if (!(await execution.files.exists(guardConfig))) {
      const configTemplate = await this.templates.read("documents/plan-guard.yaml.tmpl");
      await execution.files.writeTextAtomic(guardConfig, configTemplate);
    }
    const relativePath = `${PLAN_DIR}/${id}.yaml`;
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1, tool: "plan-init", ok: true, id, path: relativePath,
        guard_config: PLAN_CONFIG,
      });
    } else {
      execution.output.writeLine(`Wrote ${relativePath}`);
      execution.output.writeLine(`Guard config: ${PLAN_CONFIG}`);
    }
    return 0;
  }
}
