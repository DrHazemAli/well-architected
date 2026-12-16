import type { JudgeOutput } from "./judge.js";
import type { HookOutcome } from "./hookResponse.js";
import type { DriftSignal, GuardConfig, PlanDocument } from "./types.js";

function reasonOf(signals: readonly DriftSignal[], semantic?: JudgeOutput): string {
  const lines: string[] = [];
  for (const signal of signals.slice(0, 8)) {
    lines.push(`${signal.rule}${signal.locator === undefined ? "" : ` (${signal.locator})`}: ${signal.message}`);
  }
  if (semantic !== undefined && semantic.status !== "aligned") {
    lines.push(`semantic judge: ${semantic.status}`);
    for (const finding of semantic.findings.slice(0, 5)) {
      lines.push(`${finding.kind}${finding.plan_ref === undefined ? "" : ` [${finding.plan_ref}]`}: ${finding.message}`);
    }
  }
  return lines.join("\n");
}

function semanticDrift(semantic: JudgeOutput | undefined): boolean {
  return semantic !== undefined && semantic.status !== "aligned";
}

function actionPriority(actions: Array<"deny" | "ask" | "warn">): "deny" | "ask" | "warn" {
  if (actions.includes("deny")) return "deny";
  if (actions.includes("ask")) return "ask";
  return "warn";
}

export function preToolOutcome(
  signals: readonly DriftSignal[],
  config: GuardConfig,
): HookOutcome {
  if (signals.length === 0) return { action: "none" };
  const actions = signals
    .map((signal) => signal.action)
    .filter((action): action is "deny" | "ask" | "warn" => action === "deny" || action === "ask" || action === "warn");
  const action = config.mode === "warn"
    ? "warn"
    : actionPriority(actions.length > 0 ? actions : [config.pre_tool.out_of_scope]);
  return { action, reason: reasonOf(signals) };
}

export function batchOutcome(
  signals: readonly DriftSignal[],
  semantic: JudgeOutput | undefined,
  config: GuardConfig,
): HookOutcome {
  if (signals.length === 0 && !semanticDrift(semantic)) return { action: "none" };
  const hard = signals.some((signal) => signal.severity === "fail");
  const block = config.mode === "enforce" && (
    (hard && config.post_tool_batch.action === "block")
    || (semanticDrift(semantic) && config.semantic_judge.on_drift === "block")
  );
  return {
    action: block ? "block" : "warn",
    reason: reasonOf(signals, semantic) || "Plan drift detected.",
  };
}

export function stopOutcome(
  signals: readonly DriftSignal[],
  semantic: JudgeOutput | undefined,
  config: GuardConfig,
): HookOutcome {
  if (signals.length === 0 && !semanticDrift(semantic)) return { action: "none" };
  const hard = signals.some((signal) => signal.severity === "fail");
  const block = config.mode === "enforce" && (
    (hard && config.stop.action === "block")
    || (semanticDrift(semantic) && config.semantic_judge.on_drift === "block")
  );
  return {
    action: block ? "block" : "warn",
    reason: reasonOf(signals, semantic) || "Plan drift detected.",
  };
}

export function taskOutcome(signals: readonly DriftSignal[], config: GuardConfig): HookOutcome {
  if (signals.length === 0) return { action: "none" };
  const block = config.mode === "enforce" && config.task_completed.action === "block";
  return { action: block ? "block" : "warn", reason: reasonOf(signals) };
}

export function compactOutcome(
  signals: readonly DriftSignal[],
  config: GuardConfig,
  preserveText: string,
): HookOutcome {
  if (signals.length > 0 && config.mode === "enforce" && config.pre_compact.block_on_drift) {
    return { action: "block", reason: reasonOf(signals) };
  }
  if (!config.pre_compact.preserve && signals.length === 0) return { action: "none" };
  const prefix = signals.length > 0 ? `Plan drift is unresolved:\n${reasonOf(signals)}\n\n` : "";
  return { action: "context", reason: `${prefix}${preserveText}` };
}

export function planContextText(plan: PlanDocument, brief: string): string {
  return [
    `Active checked plan: ${plan.id} (${plan.status}, stage ${plan.lifecycle.stage}).`,
    "Follow the plan contract below. If implementation drifts, update the plan/decision record or ask the user; do not silently expand scope.",
    "",
    brief.trim(),
  ].join("\n");
}
