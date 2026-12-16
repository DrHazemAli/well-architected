import { InputError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import { isAbsolutePath, joinPath, resolvePath } from "../../../kernel/paths.js";
import type { GitRepository } from "../../../platform/git.js";
import { parseGuardConfig, defaultGuardConfig } from "../domain/guardConfig.js";
import { parseGuardConfigYaml, parsePlan } from "../domain/parse.js";
import { defaultGuardState, parseGuardState } from "../domain/state.js";
import type { GuardConfig, GuardState, PlanDocument } from "../domain/types.js";

export const PLAN_DIR = ".well-architected/plans";
export const PLAN_CONFIG = ".well-architected/plan-guard.yaml";
export const PROOF_DIR = ".well-architected/proofs";

export function resolvePlanPath(root: string, value: string): string {
  if (isAbsolutePath(value)) return resolvePath(value);
  if (value.includes("/") || value.endsWith(".yaml") || value.endsWith(".yml")) {
    return resolvePath(root, value);
  }
  return joinPath(root, PLAN_DIR, `${value}.yaml`);
}

export async function readPlanFile(files: FileStore, path: string): Promise<PlanDocument> {
  if (!(await files.exists(path))) {
    throw new InputError("plan-missing", `Plan file not found: ${path}`, "Run wa plan init <id> or pass a plan path.");
  }
  return parsePlan(await files.readText(path), path);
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

export async function changedPlanFiles(
  git: GitRepository,
  repo: string,
  base: string | undefined,
  signal?: AbortSignal,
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

export async function loadGuardConfig(
  files: FileStore,
  root: string,
  explicit: string | undefined,
  cwd: string,
): Promise<GuardConfig> {
  const configPath = explicit === undefined ? joinPath(root, PLAN_CONFIG) : resolvePath(cwd, explicit);
  if (!(await files.isFile(configPath))) {
    if (explicit !== undefined) throw new InputError("plan-guard-config-missing", `Guard config not found: ${configPath}`);
    return defaultGuardConfig();
  }
  return parseGuardConfig(parseGuardConfigYaml(await files.readText(configPath)));
}

export interface GuardPlanContext {
  planPath: string;
  plan: PlanDocument;
}

export async function resolveGuardPlan(
  files: FileStore,
  root: string,
  config: GuardConfig,
  explicit: string | undefined,
): Promise<GuardPlanContext | null> {
  if (explicit !== undefined) {
    const planPath = resolvePlanPath(root, explicit);
    return { planPath, plan: parsePlan(await files.readText(planPath), planPath) };
  }
  if (config.plan !== "auto") {
    const planPath = resolvePlanPath(root, config.plan);
    return { planPath, plan: parsePlan(await files.readText(planPath), planPath) };
  }
  const dir = joinPath(root, PLAN_DIR);
  if (!(await files.exists(dir))) return null;
  const entries = (await files.readdir(dir))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parsed: GuardPlanContext[] = [];
  for (const entry of entries) {
    const planPath = joinPath(dir, entry.name);
    try {
      parsed.push({ planPath, plan: parsePlan(await files.readText(planPath), planPath) });
    } catch {
      // An unreadable draft plan is ignored until it is fixed; wa plan check reports it.
    }
  }
  const active = parsed.filter((item) => item.plan.status === "implementing" || item.plan.status === "verifying");
  const pool = active.length > 0 ? active : parsed.filter((item) => item.plan.status !== "closed");
  return pool.length === 1 ? pool[0] ?? null : null;
}

export function planGuardStatePath(root: string, sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, "_") || "unknown";
  return joinPath(root, ".wa-cache/plan-guard", `${safe}.json`);
}

export async function readPlanGuardState(
  files: FileStore,
  root: string,
  sessionId: string,
): Promise<GuardState> {
  const path = planGuardStatePath(root, sessionId);
  if (!(await files.isFile(path))) return defaultGuardState();
  try {
    return parseGuardState(JSON.parse(await files.readText(path)) as unknown);
  } catch {
    return defaultGuardState();
  }
}

export async function writePlanGuardState(
  files: FileStore,
  root: string,
  sessionId: string,
  state: GuardState,
): Promise<void> {
  await files.writeTextAtomic(planGuardStatePath(root, sessionId), `${JSON.stringify(state, null, 2)}\n`);
}
