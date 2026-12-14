import { InputError, UsageError } from "../core/errors.js";
import type { ParsedOptions } from "../core/options.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { styleOf } from "../core/output.js";
import { buildSkillBrief } from "../domain/skills/brief.js";
import { categoryCounts, findSkill } from "../domain/skills/index.js";
import type { SkillRecord, SkillRepository, SkillRouter } from "../domain/skills/index.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

function skillJson(skill: SkillRecord): Record<string, unknown> {
  return {
    name: skill.name,
    description: skill.description,
    category: skill.category,
    tags: skill.tags,
    path: skill.path,
    local_path: skill.localPath,
    checks: skill.checks.map((check) => check.id),
  };
}

export class SkillsRouteCommand implements Command {
  readonly path = ["skills", "route"] as const;
  readonly summary = "Find the skills that best match an engineering task.";
  readonly usage = "wa skills route <task> [--limit N] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "limit", type: "number", description: "Maximum candidates", valueName: "N", default: 5 },
  ];

  constructor(
    private readonly repository: SkillRepository,
    private readonly router: SkillRouter,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1 });
    const query = options.positionals.join(" ").trim();
    if (query === "") throw new UsageError("Provide a task to route");
    const limit = Math.min(10, Math.max(1, options.number("limit") ?? 5));
    const catalog = await this.repository.load();
    const result = this.router.route(query, catalog, limit);

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        query,
        status: result.status,
        recommended: result.recommended === undefined ? null : skillJson(result.recommended.skill),
        candidates: result.candidates.map((match) => ({
          ...skillJson(match.skill),
          score: match.score,
          reasons: match.reasons,
        })),
      });
      return 0;
    }

    const style = styleOf(execution.output);
    if (result.candidates.length === 0) {
      execution.output.writeLine(`No skills matched "${query}".`);
      return 0;
    }

    const heading = result.status === "ambiguous"
      ? "Several skills fit; compare the leading candidates:"
      : result.status === "matched"
        ? "Best skill:"
        : "Possible skills:";
    execution.output.writeLine(style.heading(heading));
    result.candidates.forEach((match, index) => {
      const checks = match.skill.checks.length === 0
        ? ""
        : style.green(` [${match.skill.checks.length} check${match.skill.checks.length === 1 ? "" : "s"}]`);
      execution.output.writeLine(
        `${style.bold(`${index + 1}.`)} ${style.accent(match.skill.name)} ${style.muted(`(${match.skill.category}) score ${match.score}`)}${checks}`,
      );
      execution.output.writeLine(`   ${match.skill.description}`);
      execution.output.writeLine(style.muted(`   ${match.skill.localPath}`));
    });
    return 0;
  }
}

export class SkillsListCommand implements Command {
  readonly path = ["skills", "list"] as const;
  readonly summary = "List bundled skills, optionally filtered by category or tag.";
  readonly usage = "wa skills list [--category CATEGORY] [--tag TAG] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "category", type: "string", description: "Category, for example software-design or cloud/microsoft", valueName: "name" },
    { name: "tag", type: "string", description: "Require this tag", valueName: "tag" },
  ];

  constructor(private readonly repository: SkillRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options: ParsedOptions = parseOptions(argv, {
      flags: this.flags,
      allowPositionals: false,
    });
    const catalog = await this.repository.load();
    const category = options.string("category");
    const tag = options.string("tag");
    const { filterSkills } = await import("../domain/skills/index.js");
    const skills = filterSkills(catalog, {
      ...(category === undefined ? {} : { category }),
      ...(tag === undefined ? {} : { tag }),
    });

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        count: skills.length,
        skills: skills.map(skillJson),
      });
      return 0;
    }

    const style = styleOf(execution.output);
    execution.output.writeLine(style.heading(`${skills.length} skill${skills.length === 1 ? "" : "s"}`));
    for (const skill of skills) {
      execution.output.writeLine(`${style.accent(skill.name.padEnd(32))} ${style.muted(skill.category)}`);
      execution.output.writeLine(`  ${skill.path}`);
    }
    return 0;
  }
}

export class SkillsShowCommand implements Command {
  readonly path = ["skills", "show"] as const;
  readonly summary = "Show one skill: description, tags, file and the checks it ships.";
  readonly usage = "wa skills show <skill> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly repository: SkillRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const name = options.requirePositional(0, "<skill>");
    const catalog = await this.repository.load();
    const skill = findSkill(catalog, name);
    if (skill === undefined) {
      throw new UsageError(`No skill named "${name}"`, `Try wa skills route "${name}".`);
    }

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        skill: {
          ...skillJson(skill),
          checks: skill.checks.map((check) => ({
            id: check.id,
            script: check.script,
            summary: check.summary,
            usage: check.usage,
            local_path: check.localPath,
          })),
        },
      });
      return 0;
    }

    const style = styleOf(execution.output);
    execution.output.writeLine(`${style.accent(skill.name)} ${style.muted(skill.category)}`);
    execution.output.writeLine(skill.description);
    if (skill.tags.length > 0) execution.output.writeLine(style.muted(`tags: ${skill.tags.join(", ")}`));
    execution.output.writeLine(style.muted(skill.localPath));
    if (skill.checks.length === 0) {
      execution.output.writeLine("No deterministic checks.");
      return 0;
    }
    execution.output.writeLine("");
    execution.output.writeLine(style.heading("Checks"));
    for (const check of skill.checks) {
      execution.output.writeLine(`  ${style.bold(check.id)}  ${check.summary}`);
      execution.output.writeLine(style.muted(`    wa check run ${skill.name} ${check.id} -- ${check.usage}`));
    }
    return 0;
  }
}

export class SkillsBriefCommand implements Command {
  readonly path = ["skills", "brief"] as const;
  readonly summary = "Print a budgeted slice of a skill: when to use it, its decisions, workflow and checks.";
  readonly usage = "wa skills brief <skill> [--budget N] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    {
      name: "budget",
      type: "number",
      description: "Approximate token budget for the slice",
      valueName: "N",
      default: 1200,
    },
  ];

  constructor(private readonly repository: SkillRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const name = options.requirePositional(0, "<skill>");
    const catalog = await this.repository.load();
    const skill = findSkill(catalog, name);
    if (skill === undefined) {
      throw new UsageError(`No skill named "${name}"`, `Try wa skills route "${name}".`);
    }

    let markdown: string;
    try {
      markdown = await execution.files.readText(skill.localPath);
    } catch {
      throw new InputError(
        "skill-file",
        `The file for ${skill.name} is unreadable: ${skill.path}`,
        "Reinstall the package or update your checkout.",
      );
    }

    const brief = buildSkillBrief({
      name: skill.name,
      description: skill.description,
      markdown,
      source: skill.localPath,
      budget: options.number("budget"),
    });

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        skill: skill.name,
        category: skill.category,
        path: skill.path,
        local_path: skill.localPath,
        description: skill.description,
        budget_tokens: brief.budget,
        mode: brief.mode,
        tokens: brief.tokens,
        full_tokens: brief.fullTokens,
        sections: brief.sections.map((section) => ({
          heading: section.heading,
          tokens: section.tokens,
        })),
        omitted_sections: brief.omitted,
        markdown: brief.markdown,
      });
      return 0;
    }

    execution.output.write(brief.markdown);
    return 0;
  }
}

export class SkillsCategoriesCommand implements Command {
  readonly path = ["skills", "categories"] as const;
  readonly summary = "List skill categories with their skill counts.";
  readonly usage = "wa skills categories [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly repository: SkillRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const counts = categoryCounts(await this.repository.load());
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, categories: counts });
      return 0;
    }
    const style = styleOf(execution.output);
    const width = Math.max(...counts.map((entry) => entry.category.length));
    for (const entry of counts) {
      execution.output.writeLine(`${style.accent(entry.category.padEnd(width))}  ${style.muted(String(entry.count))}`);
    }
    return 0;
  }
}
