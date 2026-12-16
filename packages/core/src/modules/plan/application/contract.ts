import { InputError } from "../../../kernel/errors.js";
import type { GitRepository } from "../../../platform/git.js";
import type { CheckFinding } from "../domain/types.js";
import type { Environment } from "../../../platform/environment.js";
import type { FileStore } from "../../../kernel/files.js";
import type { ProcessResult, ProcessRunner } from "../../../platform/process.js";
import type { SkillRepository } from "../../skills/api/index.js";
import { resolveSkillCheck, runSkillCheckScript } from "../../skills/api/index.js";
import { changedPlanFiles } from "./files.js";

export async function planContractScript(
  repository: SkillRepository,
  files: FileStore,
): Promise<string> {
  const catalog = await repository.load();
  const { check } = resolveSkillCheck(catalog, "checked-plan", "plan-contract");
  if (!(await files.isFile(check.localPath))) {
    throw new InputError("check-missing", `The script for ${check.id} is missing: ${check.script}`, "Reinstall the package or update your checkout.");
  }
  return check.localPath;
}

export interface RunPlanContractOptions {
  repository: SkillRepository;
  runner: ProcessRunner;
  files: FileStore;
  env: Environment;
  root: string;
  args: readonly string[];
  signal?: AbortSignal;
  scriptOverride?: string;
  python?: string;
}

export async function runPlanContract(options: RunPlanContractOptions): Promise<ProcessResult> {
  const catalog = await options.repository.load();
  const { check } = resolveSkillCheck(catalog, "checked-plan", "plan-contract");
  return runSkillCheckScript({
    check: options.scriptOverride === undefined
      ? check
      : { ...check, localPath: options.scriptOverride },
    files: options.files,
    runner: options.runner,
    env: options.env,
    cwd: options.root,
    args: options.args,
    ...(options.python === undefined ? {} : { python: options.python }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    label: "plan-contract",
    missingInterpreterHint: "Install Python 3.9 or later, or set WA_PYTHON to its path.",
  });
}

export interface PlanFingerprintOptions {
  repository: SkillRepository;
  runner: ProcessRunner;
  files: FileStore;
  env: Environment;
  root: string;
  planPath: string;
  signal?: AbortSignal;
}

export async function planFingerprint(options: PlanFingerprintOptions): Promise<string> {
  const result = await runPlanContract({
    repository: options.repository,
    runner: options.runner,
    files: options.files,
    env: options.env,
    root: options.root,
    args: ["--fingerprint", "--root", options.root, "--json", options.planPath],
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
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

export interface GuardFindingsResult {
  findings: CheckFinding[];
  error?: string;
}

export async function guardFindings(options: {
  repository: SkillRepository;
  runner: ProcessRunner;
  files: FileStore;
  env: Environment;
  git: GitRepository;
  root: string;
  planPath: string;
  signal?: AbortSignal;
}): Promise<GuardFindingsResult> {
  const changed = await changedPlanFiles(options.git, options.root, undefined, options.signal);
  const args = ["--root", options.root, "--json"];
  for (const path of changed) args.push("--changed-file", path);
  args.push(options.planPath);
  const script = await planContractScript(options.repository, options.files);
  const result = await runPlanContract({
    repository: options.repository,
    runner: options.runner,
    files: options.files,
    env: options.env,
    root: options.root,
    args,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    scriptOverride: script,
  });
  if (result.exitCode > 1) {
    return { findings: [], error: result.stderr.trim() || result.stdout.trim() || `plan-contract exit ${result.exitCode}` };
  }
  try {
    const payload = JSON.parse(result.stdout) as unknown;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      return { findings: [], error: "plan-contract returned invalid JSON" };
    }
    const raw = (payload as Record<string, unknown>).findings;
    return { findings: Array.isArray(raw) ? raw as CheckFinding[] : [] };
  } catch {
    return { findings: [], error: "plan-contract returned unreadable output" };
  }
}
