import { InputError, UsageError } from "../../../kernel/errors.js";
import type { Environment } from "../../../platform/environment.js";
import type { ProcessResult, ProcessRunner } from "../../../platform/process.js";
import type { FileStore } from "../../../kernel/files.js";
import {
  findSkill,
  type SkillCatalog,
  type SkillCheck,
  type SkillRecord,
} from "../domain/index.js";

export interface ResolvedSkillCheck {
  skill: SkillRecord;
  check: SkillCheck;
}

/** Resolve a named check from the catalogue with CLI-friendly diagnostics. */
export function resolveSkillCheck(
  catalog: SkillCatalog,
  skillName: string,
  checkId: string | undefined,
): ResolvedSkillCheck {
  const skill = findSkill(catalog, skillName);
  if (skill === undefined) {
    throw new UsageError(`No skill named "${skillName}"`, "Run wa check list to see skills that ship checks.");
  }
  if (skill.checks.length === 0) {
    throw new UsageError(`Skill "${skill.name}" ships no checks`, "Run wa check list to see skills that ship checks.");
  }
  if (checkId === undefined) {
    throw new UsageError(
      `Name a check for ${skill.name}`,
      `Available: ${skill.checks.map((check) => check.id).join(", ")}`,
    );
  }
  const check = skill.checks.find((candidate) => candidate.id === checkId);
  if (check === undefined) {
    throw new UsageError(
      `Skill "${skill.name}" has no check "${checkId}"`,
      `Available: ${skill.checks.map((candidate) => candidate.id).join(", ")}`,
    );
  }
  return { skill, check };
}

/** The interpreter used for skill checks: `WA_PYTHON`, else `python3` (`python` on Windows). */
export function pythonCommand(env: Environment): string {
  const configured = env.get("WA_PYTHON");
  if (configured !== undefined && configured.trim() !== "") return configured.trim();
  return env.platform?.() === "win32" ? "python" : "python3";
}

export interface RunSkillCheckOptions {
  check: SkillCheck;
  files: FileStore;
  runner: ProcessRunner;
  env: Environment;
  cwd: string;
  args: readonly string[];
  python?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  /** Diagnostic subject used in missing-interpreter errors (defaults to the check id). */
  label?: string;
  /** Hint shown when the interpreter cannot be started. */
  missingInterpreterHint?: string;
}

/** Run one bundled Python check without a shell, preserving its exit code. */
export async function runSkillCheckScript(options: RunSkillCheckOptions): Promise<ProcessResult> {
  if (!(await options.files.isFile(options.check.localPath))) {
    throw new InputError(
      "check-missing",
      `The script for ${options.check.id} is missing: ${options.check.script}`,
      "Reinstall the package or update your checkout.",
    );
  }
  const python = options.python ?? pythonCommand(options.env);
  try {
    return await options.runner.run({
      command: python,
      args: [options.check.localPath, ...options.args],
      cwd: options.cwd,
      envOverrides: { PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.onStdout === undefined ? {} : { onStdout: options.onStdout }),
      ...(options.onStderr === undefined ? {} : { onStderr: options.onStderr }),
    });
  } catch (error) {
    if (error instanceof InputError && error.code === "process-start") {
      throw new InputError(
        "python-missing",
        `Could not start ${python} to run ${options.label ?? options.check.id}`,
        options.missingInterpreterHint ?? "Install Python 3.9 or later, or set WA_PYTHON (or --python) to its path.",
      );
    }
    throw error;
  }
}
