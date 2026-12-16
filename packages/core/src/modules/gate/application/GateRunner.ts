import { InputError, UsageError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import { isAbsolutePath, joinPath, resolvePath } from "../../../kernel/paths.js";
import type { Environment } from "../../../platform/environment.js";
import type { GitRepository } from "../../../platform/git.js";
import type { ProcessRunner } from "../../../platform/process.js";
import type { SkillRepository } from "../../skills/api/index.js";
import { pythonCommand, resolveSkillCheck, runSkillCheckScript } from "../../skills/api/index.js";
import {
  findingsFromPayload,
  isInScope,
  normalizePath,
  parseGateConfigYaml,
  selectChecks,
  selectSmoke,
  type GateConfig,
  type GateFinding,
  type GateMode,
} from "../domain/index.js";

const DEFAULT_CONFIG = ".well-architected/gate.yaml";
const CHECK_TIMEOUT_MS = 120_000;
const SMOKE_TIMEOUT_MS = 60_000;

export interface GateCheckResult {
  skill: string;
  check: string;
  status: "pass" | "fail" | "invalid" | "error";
  exitCode: number;
  findings: GateFinding[];
  stderr?: string;
  stdout?: string;
}

export interface GateSmokeResult {
  id: string;
  status: "pass" | "fail" | "error";
  exitCode: number;
  problems: string[];
}

export interface GateRunSummary {
  files: number;
  checks: number;
  passed: number;
  failed: number;
  invalid: number;
  smoke: number;
  smoke_passed: number;
  smoke_failed: number;
}

export interface GateRunResult {
  ok: boolean;
  mode: GateMode;
  base: string | null;
  files: string[];
  checks: GateCheckResult[];
  smoke: GateSmokeResult[];
  summary: GateRunSummary;
  exitCode: number;
}

export interface GateRunOptions {
  cwd: string;
  env: Environment;
  signal: AbortSignal;
  mode?: GateMode;
  base?: string;
  paths?: readonly string[];
  configPath?: string;
  python?: string;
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

/** Application service behind `wa gate check`; reusable by any host. */
export class GateRunner {
  constructor(
    private readonly git: GitRepository,
    private readonly files: FileStore,
    private readonly runner: ProcessRunner,
    private readonly repository: SkillRepository,
  ) {}

  async run(options: GateRunOptions): Promise<GateRunResult> {
    const repo = await this.git.root(options.cwd, options.signal);
    const configArg = options.configPath;
    const configPath = configArg === undefined
      ? joinPath(repo, DEFAULT_CONFIG)
      : (isAbsolutePath(configArg) ? configArg : resolvePath(options.cwd, configArg));
    if (!await this.files.exists(configPath)) {
      throw new InputError(
        "gate-config-missing",
        `No gate config at ${configPath}`,
        "Run wa gate init to write one, or pass --config FILE.",
      );
    }

    let text: string;
    try {
      text = await this.files.readText(configPath);
    } catch (error) {
      throw new InputError(
        "invalid-gate-config",
        `${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const config: GateConfig = parseGateConfigYaml(text, configPath);
    const mode = options.mode ?? config.mode ?? "scope";
    const base = mode === "branch"
      ? await resolveBase(this.git, repo, options.base, config.base, options.signal)
      : undefined;
    const files = await this.scopeFiles(
      repo,
      mode,
      config,
      options.paths ?? [],
      base,
      options.signal,
    );

    if (files.length === 0) {
      return {
        ok: true,
        mode,
        base: base ?? null,
        files: [],
        checks: [],
        smoke: [],
        summary: { files: 0, checks: 0, passed: 0, failed: 0, invalid: 0, smoke: 0, smoke_passed: 0, smoke_failed: 0 },
        exitCode: 0,
      };
    }

    const catalog = await this.repository.load();
    const python = options.python ?? pythonCommand(options.env);
    const checks = selectChecks(config.checks, mode, files);
    const smokeEntries = selectSmoke(config.smoke, mode, files);
    const checkResults: GateCheckResult[] = [];
    const smokeResults: GateSmokeResult[] = [];

    for (const selected of checks) {
      const { check } = resolveSkillCheck(catalog, selected.check.skill, selected.check.check);
      const toolArgs = [
        ...(selected.check.args ?? []),
        ...(selected.check.files === true ? selected.files : []),
        "--json",
      ];
      const result = await runSkillCheckScript({
        check,
        files: this.files,
        runner: this.runner,
        env: options.env,
        cwd: repo,
        args: toolArgs,
        python,
        timeoutMs: selected.check.timeoutMs ?? CHECK_TIMEOUT_MS,
        signal: options.signal,
      });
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
          envOverrides: { PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
          signal: options.signal,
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

    return {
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
      exitCode,
    };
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
}
