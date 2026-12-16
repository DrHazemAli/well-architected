import { UsageError } from "@well-architected/core";
import { parseOptions, type FlagSpec } from "./options.js";
import { errorStyleOf, styleOf } from "./output.js";
import { LineStyler } from "./style.js";
import { findSkill, resolveSkillCheck, runSkillCheckScript, type SkillRepository, type SkillRouter } from "@well-architected/core";
import type { ProcessRunner } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

export class CheckListCommand implements Command {
  readonly path = ["check", "list"] as const;
  readonly summary = "List the deterministic checks that skills ship.";
  readonly usage = "wa check list [--skill NAME] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "skill", type: "string", description: "Only this skill's checks", valueName: "name" },
  ];

  constructor(private readonly repository: SkillRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const catalog = await this.repository.load();
    const wanted = options.string("skill");
    let skills = catalog.skills.filter((skill) => skill.checks.length > 0);
    if (wanted !== undefined) {
      const skill = findSkill(catalog, wanted);
      if (skill === undefined) throw new UsageError(`No skill named "${wanted}"`);
      skills = skill.checks.length > 0 ? [skill] : [];
    }
    skills = [...skills].sort((left, right) => left.name.localeCompare(right.name));
    const total = skills.reduce((sum, skill) => sum + skill.checks.length, 0);

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        count: total,
        checks: skills.flatMap((skill) =>
          skill.checks.map((check) => ({
            skill: skill.name,
            category: skill.category,
            id: check.id,
            script: check.script,
            summary: check.summary,
            usage: check.usage,
            local_path: check.localPath,
          })),
        ),
      });
      return 0;
    }

    const style = styleOf(execution.output);
    if (skills.length === 0) {
      execution.output.writeLine(wanted === undefined ? "No skills ship checks." : `${wanted} ships no checks.`);
      return 0;
    }
    execution.output.writeLine(
      style.heading(`${total} check${total === 1 ? "" : "s"} in ${skills.length} skill${skills.length === 1 ? "" : "s"}`),
    );
    for (const skill of skills) {
      execution.output.writeLine("");
      execution.output.writeLine(`${style.accent(skill.name)} ${style.muted(skill.category)}`);
      for (const check of skill.checks) {
        execution.output.writeLine(`  ${style.bold(check.id)}  ${check.summary}`);
        execution.output.writeLine(style.muted(`    wa check run ${skill.name} ${check.id} -- ${check.usage}`));
      }
    }
    return 0;
  }
}

export class CheckPlanCommand implements Command {
  readonly path = ["check", "plan"] as const;
  readonly summary = "Route a task and list the checks its best skills ship, with ready commands.";
  readonly usage = "wa check plan <task> [--limit N] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "limit", type: "number", description: "How many matched skills to inspect", valueName: "N", default: 3 },
  ];

  constructor(
    private readonly repository: SkillRepository,
    private readonly router: SkillRouter,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1 });
    const task = options.positionals.join(" ").trim();
    if (task === "") throw new UsageError("Provide a task to plan checks for");
    const limit = Math.min(10, Math.max(1, options.number("limit") ?? 3));
    const catalog = await this.repository.load();
    const result = this.router.route(task, catalog, limit);
    const planned = result.candidates.map((match) => ({
      match,
      commands: match.skill.checks.map((check) => `wa check run ${match.skill.name} ${check.id} -- ${check.usage}`),
    }));
    const runnable = planned.filter((entry) => entry.commands.length > 0);

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        task,
        status: result.status,
        skills: planned.map(({ match, commands }) => ({
          name: match.skill.name,
          category: match.skill.category,
          score: match.score,
          checks: match.skill.checks.map((check, index) => ({
            id: check.id,
            summary: check.summary,
            usage: check.usage,
            command: commands[index],
          })),
        })),
        commands: runnable.flatMap((entry) => entry.commands),
      });
      return 0;
    }

    const style = styleOf(execution.output);
    execution.output.writeLine(style.heading(`Plan for "${task}"`));
    if (planned.length === 0) {
      execution.output.writeLine("No skills matched. Rephrase the task or run wa skills list.");
      return 0;
    }
    if (runnable.length === 0) {
      execution.output.writeLine("None of the matched skills ship checks.");
      execution.output.writeLine(style.muted("Run wa check list to see the skills that do."));
      return 0;
    }
    for (const { match, commands } of runnable) {
      const count = commands.length;
      execution.output.writeLine("");
      execution.output.writeLine(
        `${style.accent(match.skill.name)} ${style.muted(`(${match.skill.category}) · ${count} check${count === 1 ? "" : "s"}`)}`,
      );
      match.skill.checks.forEach((check, index) => {
        execution.output.writeLine(`  ${style.bold(check.id)}  ${check.summary}`);
        execution.output.writeLine(style.muted(`    ${commands[index]}`));
      });
    }
    const withoutChecks = planned.filter((entry) => entry.commands.length === 0).map((entry) => entry.match.skill.name);
    if (withoutChecks.length > 0) {
      execution.output.writeLine("");
      execution.output.writeLine(style.muted(`Matched without checks: ${withoutChecks.join(", ")}`));
    }
    return 0;
  }
}

export class CheckRunCommand implements Command {
  readonly path = ["check", "run"] as const;
  readonly summary = "Run a skill's deterministic check and pass its exit code through.";
  readonly usage = "wa check run <skill> <check> [--json] [-- tool arguments]";
  readonly flags: readonly FlagSpec[] = [
    { ...JSON_FLAG, description: "Ask the tool for its JSON report ({schema_version, tool, ok, ...})" },
    { name: "python", type: "string", description: "Python 3.9+ interpreter (default: WA_PYTHON, then python3)", valueName: "path" },
  ];

  constructor(
    private readonly repository: SkillRepository,
    private readonly runner: ProcessRunner,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    // Everything after the first `--` belongs to the tool, untouched.
    const separator = argv.indexOf("--");
    const head = separator < 0 ? argv : argv.slice(0, separator);
    const tail = separator < 0 ? [] : argv.slice(separator + 1);
    const options = parseOptions(head, { flags: this.flags, minPositionals: 1 });
    const [skillName, checkId, ...extra] = options.positionals;
    if (skillName === undefined) throw new UsageError("Name a skill", "Run wa check list.");

    const catalog = await this.repository.load();
    const { check } = resolveSkillCheck(catalog, skillName, checkId);

    const json = options.boolean("json");
    const toolArgs = [...extra, ...tail];
    if (json && !toolArgs.includes("--json")) toolArgs.push("--json");

    const style = json ? undefined : styleOf(execution.output);
    const errorStyle = errorStyleOf(execution.output);
    const out = style === undefined
      ? undefined
      : new LineStyler(style, (text) => execution.output.write(text));
    const err = new LineStyler(errorStyle, (text) => execution.output.stderr.write(text));

    const result = await runSkillCheckScript({
      check,
      files: execution.files,
      runner: this.runner,
      env: execution.env,
      cwd: execution.cwd,
      args: toolArgs,
      ...(options.string("python") === undefined ? {} : { python: options.string("python")! }),
      signal: execution.signal,
      onStdout: (chunk) => (out === undefined ? execution.output.write(chunk) : out.push(chunk)),
      onStderr: (chunk) => err.push(chunk),
    });
    out?.flush();
    err.flush();
    return result.exitCode;
  }
}
