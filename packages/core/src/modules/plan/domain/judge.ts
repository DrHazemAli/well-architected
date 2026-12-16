import { redactText, truncateBytes } from "../../../kernel/text.js";
import type { ModelProvider } from "../../../platform/model.js";
import type { DriftSignal, DriftStatus, PlanDocument } from "./types.js";

export interface JudgeOutput {
  status: DriftStatus;
  findings: Array<{ kind: string; plan_ref?: string; message: string }>;
}

export interface JudgeContext {
  event: string;
  changedFiles: string[];
  lastMessage?: string;
  toolSummary?: string[];
}

const JUDGE_SYSTEM = [
  "You are a read-only plan-drift judge for a coding agent.",
  "Compare the implementation state against the checked plan contract: objective, definition of done,",
  "architecture decisions and boundaries, lifecycle gates, hard constraints, verifications and proofs.",
  "Look for scope creep, add-instead-of-replace, changed decisions, missing validation, unproven completion and context loss.",
  "Return one JSON object: {\"status\":\"aligned|drifting|off_track|needs-evidence\",\"findings\":[{\"kind\":\"...\",\"plan_ref\":\"...\",\"message\":\"...\"}]}.",
  "Use needs-evidence when something important lacks proof; do not invent facts absent from the input.",
].join(" ");

function compactPlan(plan: PlanDocument): Record<string, unknown> {
  return {
    id: plan.id,
    status: plan.status,
    objective: plan.objective,
    definition_of_done: plan.definition_of_done,
    out_of_scope: plan.out_of_scope,
    architecture: {
      style: plan.architecture.style,
      decisions: plan.architecture.decisions.map((decision) => ({
        id: decision.id, rule: decision.rule, reason: decision.reason,
      })),
      boundaries: plan.architecture.boundaries,
    },
    lifecycle: {
      stage: plan.lifecycle.stage,
      gates: plan.lifecycle.gates,
      evidence: plan.lifecycle.evidence,
    },
    hard_constraints: plan.hard_constraints.map((constraint) => ({
      id: constraint.id, statement: constraint.statement, proofs: constraint.proofs,
    })),
    verifications: plan.verifications.map((verification) => ({
      id: verification.id, targets: verification.targets, mode: verification.mode,
      kind: verification.kind, proof: verification.proof,
    })),
    files: plan.files,
    proofs: plan.proofs.map((proof) => ({ id: proof.id, result: proof.result, kind: proof.kind })),
  };
}

export function buildJudgePrompt(
  plan: PlanDocument,
  signals: readonly DriftSignal[],
  context: JudgeContext,
): { system: string; prompt: string } {
  const payload = {
    event: context.event,
    plan: compactPlan(plan),
    deterministic_signals: signals.map(({ rule, severity, message, locator }) => ({
      rule, severity, message, ...(locator === undefined ? {} : { locator }),
    })),
    changed_files: context.changedFiles,
    ...(context.lastMessage === undefined ? {} : { last_assistant_message: context.lastMessage }),
    ...(context.toolSummary === undefined ? {} : { tool_summary: context.toolSummary }),
  };
  const text = truncateBytes(redactText(JSON.stringify(payload)), 32 * 1024).text;
  return { system: JUDGE_SYSTEM, prompt: `Judge this plan drift state:\n${text}` };
}

const STATUSES = new Set<DriftStatus>(["aligned", "drifting", "off_track", "needs-evidence"]);

export function parseJudgeResponse(text: string): JudgeOutput | null {
  const stripped = text.replace(/```(?:json)?/gi, "").trim();
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const value = parsed as Record<string, unknown>;
  if (typeof value.status !== "string" || !STATUSES.has(value.status as DriftStatus)) return null;
  const rawFindings = Array.isArray(value.findings) ? value.findings : [];
  const findings: JudgeOutput["findings"] = [];
  for (const item of rawFindings) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const finding = item as Record<string, unknown>;
    if (typeof finding.kind !== "string" || typeof finding.message !== "string") continue;
    findings.push({
      kind: finding.kind,
      message: finding.message,
      ...(typeof finding.plan_ref === "string" ? { plan_ref: finding.plan_ref } : {}),
    });
  }
  return { status: value.status as DriftStatus, findings };
}

export async function judgePlan(
  provider: ModelProvider,
  plan: PlanDocument,
  signals: readonly DriftSignal[],
  context: JudgeContext,
  signal?: AbortSignal,
): Promise<{ output?: JudgeOutput; error?: string }> {
  const request = buildJudgePrompt(plan, signals, context);
  try {
    const response = await provider.complete({
      prompt: request.prompt,
      system: request.system,
      maxTokens: 700,
      temperature: 0,
    }, signal);
    const output = parseJudgeResponse(response.text);
    return output === null
      ? { error: "semantic judge returned an unreadable decision" }
      : { output };
  } catch (error) {
    return { error: `semantic judge failed: ${error instanceof Error ? redactText(error.message) : "unknown error"}` };
  }
}
