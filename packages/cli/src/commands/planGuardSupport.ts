import { join, resolve } from "node:path";

import { InputError } from "../core/errors.js";
import type { FileStore } from "../core/files.js";
import { parseGuardConfigYaml, parsePlan } from "../domain/plan/parse.js";
import { parseGuardConfig, defaultGuardConfig } from "../domain/plan/guardConfig.js";
import { judgePlan, type JudgeContext, type JudgeOutput } from "../domain/plan/judge.js";
import { defaultGuardState, parseGuardState, type HookPayload } from "../domain/plan/state.js";
import type {
  CheckFinding, DriftSignal, GuardConfig, GuardState, PlanDocument,
} from "../domain/plan/types.js";
import type { ModelProvider } from "../domain/model.js";
import type { ModelProviderRegistry } from "../domain/model.js";
import type { ProcessRunner } from "../domain/process.js";
import type { SkillRepository } from "../domain/skills/index.js";
import type { CommandExecution } from "./types.js";
import { PLAN_CONFIG, planContractScript, changedFiles, resolvePlanPath, runPlanContract } from "./planSupport.js";
import type { GitRepository } from "../domain/git.js";

export interface GuardPlanContext {
  planPath: string;
  plan: PlanDocument;
}

export async function loadGuardConfig(
  files: FileStore,
  root: string,
  explicit: string | undefined,
  cwd: string,
): Promise<GuardConfig> {
  const configPath = explicit === undefined ? join(root, PLAN_CONFIG) : resolve(cwd, explicit);
  if (!(await files.isFile(configPath))) {
    if (explicit !== undefined) throw new InputError("plan-guard-config-missing", `Guard config not found: ${configPath}`);
    return defaultGuardConfig();
  }
  return parseGuardConfig(parseGuardConfigYaml(await files.readText(configPath)));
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
  const dir = join(root, ".well-architected/plans");
  if (!(await files.exists(dir))) return null;
  const entries = (await files.readdir(dir))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parsed: GuardPlanContext[] = [];
  for (const entry of entries) {
    const planPath = join(dir, entry.name);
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

function statePath(root: string, sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, "_") || "unknown";
  return join(root, ".wa-cache/plan-guard", `${safe}.json`);
}

export async function readGuardState(files: FileStore, root: string, sessionId: string): Promise<GuardState> {
  const path = statePath(root, sessionId);
  if (!(await files.isFile(path))) return defaultGuardState();
  try {
    return parseGuardState(JSON.parse(await files.readText(path)) as unknown);
  } catch {
    return defaultGuardState();
  }
}

export async function writeGuardState(
  files: FileStore,
  root: string,
  sessionId: string,
  state: GuardState,
): Promise<void> {
  await files.writeTextAtomic(statePath(root, sessionId), `${JSON.stringify(state, null, 2)}\n`);
}

export async function guardFindings(
  repository: SkillRepository,
  runner: ProcessRunner,
  files: FileStore,
  git: GitRepository,
  execution: CommandExecution,
  root: string,
  planPath: string,
): Promise<{ findings: CheckFinding[]; error?: string }> {
  const changed = await changedFiles(git, root, undefined, execution.signal);
  const args = ["--root", root, "--json"];
  for (const path of changed) args.push("--changed-file", path);
  args.push(planPath);
  const script = await planContractScript(repository, files);
  const result = await runPlanContract(repository, runner, execution, root, args, script);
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

export function createJudgeProvider(
  config: GuardConfig,
  providers: ModelProviderRegistry,
  projectRoot?: string,
): { provider?: ModelProvider; error?: string } {
  const judge = config.semantic_judge;
  if (!judge.enabled) return {};
  if (judge.provider === undefined || judge.provider.trim() === "") {
    return { error: "semantic_judge.provider is not configured" };
  }
  try {
    return {
      provider: providers.create({
        provider: judge.provider,
        ...(judge.model === undefined ? {} : { model: judge.model }),
        ...(judge.api_base === undefined ? {} : { apiBase: judge.api_base }),
        ...(judge.key_env === undefined ? {} : { keyEnv: judge.key_env }),
        ...(projectRoot === undefined ? {} : { projectRoot }),
      }),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export async function runSemanticJudge(
  provider: ModelProvider,
  plan: PlanDocument,
  signals: readonly DriftSignal[],
  context: JudgeContext,
  timeoutSeconds: number,
  parent: AbortSignal,
): Promise<{ output?: JudgeOutput; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);
  timer.unref();
  const onAbort = (): void => controller.abort();
  parent.addEventListener("abort", onAbort, { once: true });
  try {
    return await judgePlan(provider, plan, signals, context, controller.signal);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", onAbort);
  }
}

export function toolSummary(payload: HookPayload): string[] | undefined {
  if (!Array.isArray((payload as Record<string, unknown>).tool_calls)) return undefined;
  const calls = (payload as Record<string, unknown>).tool_calls as unknown[];
  return calls.slice(0, 20).map((call) => {
    if (typeof call !== "object" || call === null) return "tool";
    const row = call as Record<string, unknown>;
    const name = typeof row.tool_name === "string" ? row.tool_name : "tool";
    const input = typeof row.tool_input === "object" && row.tool_input !== null
      ? Object.keys(row.tool_input as Record<string, unknown>).join(",")
      : "";
    return `${name}(${input})`;
  });
}
