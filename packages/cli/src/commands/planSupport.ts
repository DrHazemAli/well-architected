import { createHash } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";

import { InputError } from "../core/errors.js";
import type { FileStore } from "../core/files.js";
import type { SkillRepository } from "../domain/skills/index.js";
import type { ProcessRunner, ProcessResult } from "../infrastructure/process/NodeProcessRunner.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import { parsePlan } from "../domain/plan/parse.js";
import type { PlanDocument } from "../domain/plan/types.js";
import { pythonCommand, resolveCheck } from "./check.js";
import type { CommandExecution } from "./types.js";

export const PLAN_DIR = ".well-architected/plans";
export const PLAN_CONFIG = ".well-architected/plan-guard.yaml";
export const PROOF_DIR = ".well-architected/proofs";

export async function repoRoot(git: GitRepository, cwd: string, signal: AbortSignal): Promise<string> {
  try {
    return await git.root(cwd, signal);
  } catch (error) {
    if (error instanceof InputError && error.code === "not-a-repository") return resolve(cwd);
    throw error;
  }
}

export function resolvePlanPath(root: string, value: string): string {
  if (isAbsolute(value)) return resolve(value);
  if (value.includes("/") || value.endsWith(".yaml") || value.endsWith(".yml")) {
    return resolve(root, value);
  }
  return join(root, PLAN_DIR, `${value}.yaml`);
}

export async function readPlan(files: FileStore, path: string): Promise<PlanDocument> {
  if (!(await files.exists(path))) {
    throw new InputError("plan-missing", `Plan file not found: ${path}`, "Run wa plan init <id> or pass a plan path.");
  }
  return parsePlan(await files.readText(path), path);
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function parseStatusPaths(status: string): string[] {
  const paths: string[] = [];
  for (const line of status.split("\n")) {
    if (line.startsWith("## ") || line.length < 4) continue;
    let raw = line.slice(3).trim();
    const arrow = raw.indexOf(" -> ");
    if (arrow >= 0) raw = raw.slice(arrow + 4);
    if (raw.startsWith('"') && raw.endsWith('"')) raw = raw.slice(1, -1);
    if (raw !== "") paths.push(raw.replace(/\\/g, "/"));
  }
  return paths;
}

export async function changedFiles(
  git: GitRepository,
  repo: string,
  base: string | undefined,
  signal: AbortSignal,
): Promise<string[]> {
  const result = new Set<string>();
  try {
    for (const path of parseStatusPaths(await git.status(repo, signal))) result.add(path);
    if (base !== undefined) for (const path of await git.branchPaths(repo, base, signal)) result.add(path);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
  }
  return [...result].sort();
}

export async function planContractScript(
  repository: SkillRepository,
  files: FileStore,
): Promise<string> {
  const catalog = await repository.load();
  const { check } = resolveCheck(catalog, "checked-plan", "plan-contract");
  if (!(await files.isFile(check.localPath))) {
    throw new InputError("check-missing", `The script for ${check.id} is missing: ${check.script}`, "Reinstall the package or update your checkout.");
  }
  return check.localPath;
}

export async function runPlanContract(
  repository: SkillRepository,
  runner: ProcessRunner,
  execution: CommandExecution,
  root: string,
  args: readonly string[],
  scriptOverride?: string,
): Promise<ProcessResult> {
  const script = scriptOverride ?? await planContractScript(repository, execution.files);
  const python = pythonCommand(execution.env);
  try {
    return await runner.run({
      command: python,
      args: [script, ...args],
      cwd: root,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
      signal: execution.signal,
    });
  } catch (error) {
    if (error instanceof InputError && error.code === "process-start") {
      throw new InputError(
        "python-missing",
        `Could not start ${python} to run plan-contract`,
        "Install Python 3.9 or later, or set WA_PYTHON to its path.",
      );
    }
    throw error;
  }
}

export async function planFingerprint(
  repository: SkillRepository,
  runner: ProcessRunner,
  execution: CommandExecution,
  root: string,
  planPath: string,
): Promise<string> {
  const result = await runPlanContract(
    repository, runner, execution, root,
    ["--fingerprint", "--root", root, "--json", planPath],
  );
  if (result.exitCode !== 0) {
    throw new InputError("plan-fingerprint", `Could not compute plan fingerprint: ${result.stderr.trim() || result.stdout.trim()}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout) as unknown;
  } catch {
    throw new InputError("plan-fingerprint", "plan fingerprint output was not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new InputError("plan-fingerprint", "plan fingerprint output is invalid");
  }
  const fingerprint = (parsed as Record<string, unknown>).fingerprint;
  if (typeof fingerprint !== "string" || fingerprint === "") {
    throw new InputError("plan-fingerprint", "plan fingerprint is missing");
  }
  return fingerprint;
}
