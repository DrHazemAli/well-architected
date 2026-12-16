import { join, resolve } from "node:path";

import { InputError } from "@well-architected/core";
import { parseOptions, type FlagSpec } from "./options.js";
import { styleOf } from "./output.js";
import {
  gateTemplate,
  GATE_MODES,
  type GateMode,
  type GateRunner,
  type GateRunResult,
} from "@well-architected/core";
import type { GitRepository } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

const DEFAULT_CONFIG = ".well-architected/gate.yaml";

export class GateInitCommand implements Command {
  readonly path = ["gate", "init"] as const;
  readonly summary = "Write a gate configuration template.";
  readonly usage = "wa gate init [--mode commit|branch|scope] [--output FILE] [--force] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    {
      name: "mode",
      type: "string",
      choices: GATE_MODES,
      description: "Default mode written to the template",
      valueName: "mode",
      default: "scope",
    },
    { name: "output", type: "string", description: "Write the template to this path instead", valueName: "file" },
    { name: "force", type: "boolean", description: "Replace an existing file" },
  ];

  constructor(private readonly git: GitRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const repo = await this.git.root(execution.cwd, execution.signal);
    const mode = options.string("mode") as GateMode;
    const output = options.string("output");
    const target = output === undefined ? join(repo, DEFAULT_CONFIG) : resolve(execution.cwd, output);

    if (!options.boolean("force") && await execution.files.exists(target)) {
      throw new InputError(
        "gate-config-exists",
        `Refusing to replace ${target}`,
        "Pass --force to replace it.",
      );
    }
    await execution.files.writeTextAtomic(target, gateTemplate(mode));
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, tool: "gate-init", ok: true, path: target, mode });
    } else {
      execution.output.writeLine(`Wrote ${target} (mode ${mode})`);
    }
    return 0;
  }
}

export class GateCheckCommand implements Command {
  readonly path = ["gate", "check"] as const;
  readonly summary = "Run the configured deterministic checks for commit, branch or scope.";
  readonly usage = "wa gate check [--mode commit|branch|scope] [--base REF] [--path PATH]... [--config FILE] [--python PATH] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "mode", type: "string", choices: GATE_MODES, description: "Gate mode", valueName: "mode" },
    { name: "base", type: "string", description: "Base revision for branch mode", valueName: "ref" },
    { name: "path", type: "list", description: "Scope path or glob for scope mode; repeatable", valueName: "path" },
    { name: "config", type: "string", description: "Gate config file (default: .well-architected/gate.yaml)", valueName: "file" },
    { name: "python", type: "string", description: "Python interpreter for checks", valueName: "path" },
  ];

  constructor(private readonly gate: GateRunner) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const modeOption = options.string("mode") as GateMode | undefined;
    const configPath = options.string("config");
    const python = options.string("python");
    const result = await this.gate.run({
      cwd: execution.cwd,
      env: execution.env,
      signal: execution.signal,
      ...(modeOption === undefined ? {} : { mode: modeOption }),
      ...(options.string("base") === undefined ? {} : { base: options.string("base")! }),
      paths: options.list("path"),
      ...(configPath === undefined ? {} : { configPath }),
      ...(python === undefined ? {} : { python }),
    });

    if (result.files.length === 0) {
      if (options.boolean("json")) {
        execution.output.json({
          schema_version: 1,
          tool: "gate",
          ok: true,
          mode: result.mode,
          base: result.base,
          files: [],
          checks: [],
          smoke: [],
          summary: result.summary,
        });
      } else {
        execution.output.writeLine(`Gate (${result.mode}): no files in scope.`);
      }
      return 0;
    }

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        tool: "gate",
        ok: result.ok,
        mode: result.mode,
        base: result.base,
        files: result.files,
        checks: result.checks,
        smoke: result.smoke,
        summary: result.summary,
      });
    } else {
      this.printReport(execution, result, result.summary.passed, result.summary.failed, result.summary.invalid);
    }
    return result.exitCode;
  }

  private printReport(
    execution: CommandExecution,
    result: GateRunResult,
    passed: number,
    failed: number,
    invalid: number,
  ): void {
    const style = styleOf(execution.output);
    const { mode, files, checks, smoke } = result;
    const header = `Gate (${mode}) · ${files.length} file${files.length === 1 ? "" : "s"} · ${checks.length} check${checks.length === 1 ? "" : "s"} · ${smoke.length} smoke`;
    execution.output.writeLine(style.heading(header));
    for (const check of checks) {
      const word = check.status === "pass" ? style.green("PASS") : check.status === "fail" ? style.red("FAIL") : style.yellow("INVALID");
      execution.output.writeLine(`${word} ${check.skill}/${check.check}`);
      if (check.status === "pass") continue;
      for (const finding of check.findings) {
        const where = finding.locator === "" ? "" : ` ${style.muted(finding.locator)}`;
        execution.output.writeLine(`  ${style.bold(finding.rule)}${where}: ${finding.message}`);
      }
      if (check.findings.length === 0 && check.stderr !== undefined) {
        execution.output.writeLine(style.muted(`  ${check.stderr.split("\n")[0] ?? ""}`));
      }
    }
    for (const item of smoke) {
      const word = item.status === "pass" ? style.green("PASS") : style.red("FAIL");
      execution.output.writeLine(`${word} smoke/${item.id}`);
      for (const problem of item.problems) execution.output.writeLine(`  ${problem}`);
    }
    execution.output.writeLine("");
    execution.output.writeLine(`${passed} passed, ${failed} failed, ${invalid} invalid of ${checks.length} checks`);
    if (smoke.length > 0) {
      execution.output.writeLine(`${smoke.filter((item) => item.status === "pass").length} passed, ${smoke.filter((item) => item.status !== "pass").length} failed of ${smoke.length} smoke tests`);
    }
  }
}
