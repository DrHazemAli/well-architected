import { isAbsolute, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { styleOf } from "../core/output.js";
import {
  findingsFromPayload,
  gateTemplate,
  GATE_MODES,
  isInScope,
  normalizePath,
  parseGateConfig,
  selectChecks,
  selectSmoke,
  type GateConfig,
  type GateFinding,
  type GateMode,
} from "../domain/gate/index.js";
import type { SkillRepository } from "../domain/skills/index.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import type { ProcessRunner } from "../infrastructure/process/NodeProcessRunner.js";
import { pythonCommand, resolveCheck } from "./check.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

const DEFAULT_CONFIG = ".well-architected/gate.yaml";
const CHECK_TIMEOUT_MS = 120_000;
const SMOKE_TIMEOUT_MS = 60_000;

interface GateCheckResult {
  skill: string;
  check: string;
  status: "pass" | "fail" | "invalid" | "error";
  exitCode: number;
  findings: GateFinding[];
  stderr?: string;
  stdout?: string;
}

interface GateSmokeResult {
  id: string;
  status: "pass" | "fail" | "error";
  exitCode: number;
  problems: string[];
}

function sortedUnique(paths: readonly string[]): string[] {
  return [...new Set(paths.map(normalizePath).filter((path) => path !== ""))].sort();
}

async function resolveBase(
  git: GitRepository,
  repo: string,
  explicit: string | undefined,
  configured: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  const candidates = [explicit, configured, "origin/main", "main"]
    .filter((candidate): candidate is string => candidate !== undefined && candidate.trim() !== "");
  for (const candidate of candidates) {
    try {
      return await git.resolveRevision(repo, candidate, signal);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
    }
  }
  throw new InputError(
    "gate-base",
    "Cannot determine the branch base revision",
    "Pass --base REF, for example --base main, or set base in .well-architected/gate.yaml.",
  );
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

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

  constructor(
    private readonly repository: SkillRepository,
    private readonly git: GitRepository,
    private readonly runner: ProcessRunner,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const repo = await this.git.root(execution.cwd, execution.signal);
    const configArg = options.string("config");
    const configPath = configArg === undefined
      ? join(repo, DEFAULT_CONFIG)
      : (isAbsolute(configArg) ? configArg : resolve(execution.cwd, configArg));
    if (!await execution.files.exists(configPath)) {
      throw new InputError(
        "gate-config-missing",
        `No gate config at ${configPath}`,
        "Run wa gate init to write one, or pass --config FILE.",
      );
    }

    let parsed: unknown;
    try {
      parsed = parseYaml(await execution.files.readText(configPath));
    } catch (error) {
      throw new InputError(
        "invalid-gate-config",
        `${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const config: GateConfig = parseGateConfig(parsed);
    const mode = (options.string("mode") as GateMode | undefined) ?? config.mode ?? "scope";
    const requestedPaths = options.list("path");
    const baseFlag = options.string("base");
    const base = mode === "branch"
      ? await resolveBase(this.git, repo, baseFlag, config.base, execution.signal)
      : undefined;
    const files = await this.scopeFiles(repo, mode, config, requestedPaths, base, execution.signal);

    if (files.length === 0) {
      const message = `Gate (${mode}): no files in scope.`;
      if (options.boolean("json")) {
        execution.output.json({
          schema_version: 1, tool: "gate", ok: true, mode, base: base ?? null,
          files: [], checks: [], smoke: [],
          summary: { files: 0, checks: 0, passed: 0, failed: 0, invalid: 0, smoke: 0, smoke_passed: 0, smoke_failed: 0 },
        });
      } else {
        execution.output.writeLine(message);
      }
      return 0;
    }

    const catalog = await this.repository.load();
    const python = options.string("python") ?? pythonCommand(execution.env);
    const checks = selectChecks(config.checks, mode, files);
    const smokeEntries = selectSmoke(config.smoke, mode, files);
    const checkResults: GateCheckResult[] = [];
    const smokeResults: GateSmokeResult[] = [];

    for (const selected of checks) {
      const { check } = resolveCheck(catalog, selected.check.skill, selected.check.check);
      if (!(await execution.files.isFile(check.localPath))) {
        throw new InputError(
          "check-missing",
          `The script for ${check.id} is missing: ${check.script}`,
          "Reinstall the package or update your checkout.",
        );
      }
      const toolArgs = [
        ...(selected.check.args ?? []),
        ...(selected.check.files === true ? selected.files : []),
        "--json",
      ];
      let result;
      try {
        result = await this.runner.run({
          command: python,
          args: [check.localPath, ...toolArgs],
          cwd: repo,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
          signal: execution.signal,
          timeoutMs: selected.check.timeoutMs ?? CHECK_TIMEOUT_MS,
        });
      } catch (error) {
        if (error instanceof InputError && error.code === "process-start") {
          throw new InputError(
            "python-missing",
            `Could not start ${python} to run ${check.id}`,
            "Install Python 3.9 or later, or set WA_PYTHON (or --python) to its path.",
          );
        }
        throw error;
      }
      const payload = parseJson(result.stdout);
      const findings = findingsFromPayload(payload);
      let status: GateCheckResult["status"];
      if (result.exitCode === 0) {
        status = payload !== null && payload.ok === true ? "pass" : "error";
      } else if (result.exitCode === 1) {
        status = "fail";
      } else if (result.exitCode === 2) {
        status = "invalid";
      } else {
        status = "error";
      }
      checkResults.push({
        skill: selected.check.skill,
        check: selected.check.check,
        status,
        exitCode: result.exitCode,
        findings,
        ...(result.stderr.trim() === "" ? {} : { stderr: result.stderr.slice(-4000) }),
        ...(payload === null ? { stdout: result.stdout.slice(-4000) } : {}),
      });
    }

    for (const entry of smokeEntries) {
      const [command, ...args] = entry.command;
      if (command === undefined) {
        smokeResults.push({ id: entry.id, status: "error", exitCode: 2, problems: ["empty command"] });
        continue;
      }
      try {
        const result = await this.runner.run({
          command,
          args,
          cwd: repo,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
          signal: execution.signal,
          timeoutMs: entry.timeoutMs ?? SMOKE_TIMEOUT_MS,
        });
        const problems: string[] = [];
        if (result.timedOut) problems.push("timed out");
        if (result.exitCode !== 0) problems.push(`exit ${result.exitCode}`);
        for (const needle of entry.expectStdout ?? []) {
          if (!result.stdout.includes(needle)) problems.push(`stdout lacks ${JSON.stringify(needle)}`);
        }
        const status: GateSmokeResult["status"] = result.timedOut
          ? "error"
          : problems.length === 0
            ? "pass"
            : "fail";
        smokeResults.push({ id: entry.id, status, exitCode: result.exitCode, problems });
      } catch (error) {
        smokeResults.push({
          id: entry.id,
          status: "error",
          exitCode: 2,
          problems: [error instanceof Error ? error.message : String(error)],
        });
      }
    }

    const failed = checkResults.filter((result) => result.status === "fail").length;
    const invalid = checkResults.filter((result) => result.status === "invalid" || result.status === "error").length;
    const passed = checkResults.filter((result) => result.status === "pass").length;
    const smokeFailed = smokeResults.filter((result) => result.status !== "pass").length;
    const smokePassed = smokeResults.filter((result) => result.status === "pass").length;
    const exitCode = invalid > 0 || smokeResults.some((result) => result.status === "error")
      ? 2
      : failed > 0 || smokeFailed > 0
        ? 1
        : 0;

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        tool: "gate",
        ok: exitCode === 0,
        mode,
        base: base ?? null,
        files,
        checks: checkResults,
        smoke: smokeResults,
        summary: {
          files: files.length,
          checks: checkResults.length,
          passed,
          failed,
          invalid,
          smoke: smokeResults.length,
          smoke_passed: smokePassed,
          smoke_failed: smokeFailed,
        },
      });
    } else {
      this.printReport(execution, mode, files, checkResults, smokeResults, passed, failed, invalid);
    }
    return exitCode;
  }

  private async scopeFiles(
    repo: string,
    mode: GateMode,
    config: GateConfig,
    requestedPaths: readonly string[],
    base: string | undefined,
    signal: AbortSignal,
  ): Promise<string[]> {
    if (mode === "commit") {
      const results = await Promise.all([
        this.git.stagedPaths(repo, signal),
        this.git.unstagedPaths(repo, signal),
        this.git.untrackedPaths(repo, signal),
      ]);
      return sortedUnique(results.flat());
    }
    if (mode === "branch") {
      if (base === undefined) throw new UsageError("Branch mode needs a base revision");
      const results = await Promise.all([
        this.git.branchPaths(repo, base, signal),
        this.git.stagedPaths(repo, signal),
        this.git.unstagedPaths(repo, signal),
        this.git.untrackedPaths(repo, signal),
      ]);
      return sortedUnique(results.flat());
    }
    const results = await Promise.all([
      this.git.trackedPaths(repo, signal),
      this.git.untrackedPaths(repo, signal),
    ]);
    const all = sortedUnique(results.flat());
    const roots = requestedPaths.length > 0 ? requestedPaths : (config.paths ?? ["."]);
    return all.filter((file) => roots.some((root) => isInScope(file, root)));
  }

  private printReport(
    execution: CommandExecution,
    mode: GateMode,
    files: readonly string[],
    checks: readonly GateCheckResult[],
    smoke: readonly GateSmokeResult[],
    passed: number,
    failed: number,
    invalid: number,
  ): void {
    const style = styleOf(execution.output);
    const header = `Gate (${mode}) · ${files.length} file${files.length === 1 ? "" : "s"} · ${checks.length} check${checks.length === 1 ? "" : "s"} · ${smoke.length} smoke`;
    execution.output.writeLine(style.heading(header));
    for (const result of checks) {
      const word = result.status === "pass" ? style.green("PASS") : result.status === "fail" ? style.red("FAIL") : style.yellow("INVALID");
      execution.output.writeLine(`${word} ${result.skill}/${result.check}`);
      if (result.status === "pass") continue;
      for (const finding of result.findings) {
        const where = finding.locator === "" ? "" : ` ${style.muted(finding.locator)}`;
        execution.output.writeLine(`  ${style.bold(finding.rule)}${where}: ${finding.message}`);
      }
      if (result.findings.length === 0 && result.stderr !== undefined) {
        execution.output.writeLine(style.muted(`  ${result.stderr.split("\n")[0] ?? ""}`));
      }
    }
    for (const result of smoke) {
      const word = result.status === "pass" ? style.green("PASS") : style.red("FAIL");
      execution.output.writeLine(`${word} smoke/${result.id}`);
      for (const problem of result.problems) execution.output.writeLine(`  ${problem}`);
    }
    execution.output.writeLine("");
    execution.output.writeLine(`${passed} passed, ${failed} failed, ${invalid} invalid of ${checks.length} checks`);
    if (smoke.length > 0) {
      execution.output.writeLine(`${smoke.filter((item) => item.status === "pass").length} passed, ${smoke.filter((item) => item.status !== "pass").length} failed of ${smoke.length} smoke tests`);
    }
  }
}
