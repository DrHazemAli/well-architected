import { isRecord } from "../../../kernel/values.js";
import { InputError } from "../../../kernel/errors.js";
import { isAbsolutePath, joinPath, relativePosixPath, resolvePath } from "../../../kernel/paths.js";
import type { FileStore } from "../../../kernel/files.js";
import { redactText, truncateBytes } from "../../../kernel/text.js";
import type { ModelProvider } from "../../../platform/model.js";
import type { GitRepository } from "../../../platform/git.js";
import {
  safeJson,
  type GuardAction,
  type GuardCategory,
  type GuardDecision,
  type GuardVerdict,
  type PinnedPlan,
} from "../domain/index.js";

export class PlanPinService {
  constructor(
    private readonly git: GitRepository,
    private readonly files: FileStore,
  ) {}

  async resolve(
    cwd: string,
    planPath: string,
    planRef: string,
    signal?: AbortSignal,
  ): Promise<PinnedPlan> {
    const root = await this.git.root(cwd, signal);
    const absolute = isAbsolutePath(planPath) ? resolvePath(planPath) : resolvePath(cwd, planPath);
    const rel = relativePosixPath(root, absolute);
    if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolutePath(rel)) {
      throw new InputError("plan-path", "The approved plan must be inside the Git checkout");
    }
    const gitPath = rel;
    const revision = await this.git.resolveRevision(root, planRef, signal);
    const content = await this.git.showFile(root, revision, gitPath, signal);
    let workingTreeDiffers = false;
    try {
      const current = await this.files.readText(joinPath(root, rel));
      workingTreeDiffers = current !== content;
    } catch {
      workingTreeDiffers = true;
    }
    return {
      path: gitPath,
      ref: planRef,
      revision,
      content,
      workingTreeDiffers,
    };
  }
}

const MODEL_SYSTEM = [
  "You are a read-only decision guardrail for a coding agent.",
  "Classify the proposed tool action against the approved plan and security policy.",
  "Look for scope drift from the approved plan, possible secret or data leaks, risky or destructive actions, and security findings.",
  "Return one JSON object with: verdict (allow, review, deny), category (scope, leak, risk, security, policy), reason (short, no secrets), and plan_clause.",
  "For a scope denial, plan_clause must be a short exact quote from the approved plan.",
  "Never include raw secret values. If uncertain, use review.",
].join(" ");

export interface ClassifyOptions {
  action: GuardAction;
  plan?: PinnedPlan;
  provider: ModelProvider;
  signal?: AbortSignal;
}

export async function classifyWithModel(options: ClassifyOptions): Promise<GuardDecision> {
  const redactedInput = truncateBytes(redactText(safeJson(options.action.input)), 12 * 1024).text;
  const plan = options.plan === undefined
    ? "No approved plan was pinned. Do not deny for scope."
    : [
        `Approved plan: ${options.plan.path} at ${options.plan.revision}`,
        options.plan.workingTreeDiffers
          ? "The working copy differs from the pinned revision. Use the pinned revision."
          : "The working copy matches the pinned revision.",
        truncateBytes(redactText(options.plan.content), 64 * 1024).text,
      ].join("\n");
  const prompt = [
    `Tool: ${options.action.tool}`,
    "Action input (redacted, bounded):",
    redactedInput,
    "",
    plan,
  ].join("\n");

  let text: string;
  try {
    const response = await options.provider.complete(
      { prompt, system: MODEL_SYSTEM, maxTokens: 500, temperature: 0 },
      options.signal,
    );
    text = response.text;
  } catch (error) {
    return {
      verdict: "review",
      category: "policy",
      reason: `Guard model failed: ${error instanceof Error ? redactText(error.message) : "unknown error"}`,
      source: "model",
    };
  }

  const parsed = parseModelDecision(text);
  if (parsed === null) {
    return {
      verdict: "review",
      category: "policy",
      reason: "Guard model returned an unreadable decision",
      source: "model",
    };
  }

  let verdict = parsed.verdict;
  let reason = parsed.reason;
  if (verdict === "deny" && parsed.category === "scope") {
    if (options.plan === undefined || parsed.planClause === undefined) {
      verdict = "review";
      reason = "A scope denial needs a pinned plan clause; review required";
    } else if (!clauseAppears(parsed.planClause, options.plan.content)) {
      verdict = "review";
      reason = "The cited plan clause was not found in the pinned plan; review required";
    }
  } else if (verdict === "deny") {
    verdict = "review";
    reason = `${reason} Review required for model-identified ${parsed.category} risk`;
  }

  return {
    verdict,
    category: parsed.category,
    reason,
    source: "model",
    ...(parsed.planClause === undefined ? {} : { planClause: parsed.planClause }),
  };
}

interface ModelDecision {
  verdict: GuardVerdict;
  category: Exclude<GuardCategory, "none" | "credential" | "prohibited-operation">;
  reason: string;
  planClause?: string;
}


function parseModelDecision(text: string): ModelDecision | null {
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
  if (!isRecord(parsed)) return null;
  const verdict = parsed.verdict;
  const category = parsed.category;
  const reason = parsed.reason;
  if (
    verdict !== "allow" && verdict !== "review" && verdict !== "deny" ||
    category !== "scope" && category !== "leak" && category !== "risk" &&
      category !== "security" && category !== "policy" ||
    typeof reason !== "string" || reason.trim() === ""
  ) {
    return null;
  }
  if (parsed.plan_clause !== undefined && typeof parsed.plan_clause !== "string") return null;
  return {
    verdict,
    category,
    reason: truncateBytes(redactText(reason), 500).text,
    ...(typeof parsed.plan_clause === "string" && parsed.plan_clause.trim() !== ""
      ? { planClause: parsed.plan_clause.trim() }
      : {}),
  };
}

function clauseAppears(clause: string, plan: string): boolean {
  const normalise = (value: string): string => value.replace(/\s+/g, " ").trim().toLowerCase();
  const wanted = normalise(clause);
  return wanted.length >= 8 && normalise(plan).includes(wanted);
}
