import type { ModelProvider, ModelProviderRegistry } from "../../../platform/model.js";
import type { Scheduler } from "../../../kernel/clock.js";
import type { GuardConfig, DriftSignal, PlanDocument } from "../domain/types.js";
import type { HookPayload } from "../domain/state.js";
import { judgePlan, type JudgeContext, type JudgeOutput } from "../domain/judge.js";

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
  scheduler: Scheduler,
): Promise<{ output?: JudgeOutput; error?: string }> {
  const controller = new AbortController();
  const timer = scheduler.schedule(timeoutSeconds * 1000, () => controller.abort());
  const onAbort = (): void => controller.abort();
  parent.addEventListener("abort", onAbort, { once: true });
  try {
    return await judgePlan(provider, plan, signals, context, controller.signal);
  } finally {
    timer.cancel();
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
