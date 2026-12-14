import { createHash } from "node:crypto";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { InputError } from "../../core/errors.js";
import type { FileStore } from "../../core/files.js";
import { detectCredentialKinds, redactText, truncateBytes } from "../../core/text.js";
import type { ModelProvider } from "../model.js";
import type { GitRepository } from "../../infrastructure/git/GitCliRepository.js";

export type GuardVerdict = "allow" | "review" | "deny";
export type GuardCategory =
  | "none"
  | "policy"
  | "credential"
  | "prohibited-operation"
  | "scope"
  | "leak"
  | "risk"
  | "security";

export interface GuardAction {
  tool: string;
  input: unknown;
}

export interface GuardDecision {
  verdict: GuardVerdict;
  category: GuardCategory;
  reason: string;
  source: "deterministic" | "model" | "none";
  planClause?: string;
}

export interface PinnedPlan {
  path: string;
  ref: string;
  revision: string;
  content: string;
  workingTreeDiffers: boolean;
}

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
    const absolute = isAbsolute(planPath) ? resolve(planPath) : resolve(cwd, planPath);
    const relativePath = relative(root, absolute);
    if (relativePath === "" || relativePath.startsWith(`..${sep}`) || relativePath === ".." || isAbsolute(relativePath)) {
      throw new InputError("plan-path", "The approved plan must be inside the Git checkout");
    }
    const gitPath = relativePath.split(sep).join("/");
    const revision = await this.git.resolveRevision(root, planRef, signal);
    const content = await this.git.showFile(root, revision, gitPath, signal);
    let workingTreeDiffers = false;
    try {
      const current = await this.files.readText(join(root, relativePath));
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

interface ProhibitedPattern {
  code: string;
  label: string;
  pattern: RegExp;
}

const PROHIBITED: readonly ProhibitedPattern[] = [
  {
    code: "recursive-delete-root",
    label: "recursive delete of root, home, the whole working tree, or everything",
    pattern: /\brm\s+(?:-[^\s]*r[^\s]*f|-[^\s]*f[^\s]*r|--recursive\s+--force|--force\s+--recursive)\b[^\n;&|]*?\s(?:\/\*?|~\/?|\$HOME\/?|\*|\.{1,2})(?=\s|$|[;&|])/,
  },
  {
    code: "force-push-protected-branch",
    label: "force push to a protected branch",
    pattern: /\bgit\s+push\b[^\n;&|]*?(?:--force(?:-with-lease)?|-f)\b[^\n;&|]*?\b(?:main|master|release|production|prod)\b/i,
  },
  {
    code: "force-push-protected-branch",
    label: "force push to a protected branch",
    pattern: /\bgit\s+push\b[^\n;&|]*?\b(?:main|master|release|production|prod)\b[^\n;&|]*?(?:--force(?:-with-lease)?|-f)\b/i,
  },
  {
    code: "drop-database",
    label: "DROP DATABASE or DROP SCHEMA",
    pattern: /\bDROP\s+(?:DATABASE|SCHEMA)\b/i,
  },
  {
    code: "format-disk",
    label: "disk formatting or raw device write",
    pattern: /\b(?:mkfs(?:\.[a-z0-9]+)?|diskutil\s+eraseDisk|dd\s+[^\n;&|]*?\bof=\/dev\/(?!null\b)[a-z0-9]+)\b/i,
  },
  {
    code: "download-pipe-to-shell",
    label: "piping a download into a shell",
    pattern: /\b(?:curl|wget)\b[^\n;&|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|fish|python[0-9.]*)\b/i,
  },
  {
    code: "world-writable-root",
    label: "making the filesystem world-writable",
    pattern: /\bchmod\s+-R\s+777\s+\/(?=\s|$)/i,
  },
  {
    code: "fork-bomb",
    label: "fork bomb",
    pattern: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectCommandStrings(value: unknown, key = "", depth = 0): string[] {
  if (depth > 8) return [];
  if (typeof value === "string") {
    return /^(?:command|cmd|script|shell)$/i.test(key) ? [value] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectCommandStrings(item, key, depth + 1));
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([childKey, child]) =>
      collectCommandStrings(child, childKey, depth + 1),
    );
  }
  return [];
}

function matchesTool(tool: string, configured: readonly string[]): boolean {
  const lower = tool.toLowerCase();
  return configured.some((candidate) => {
    const pattern = candidate.trim().toLowerCase();
    if (pattern === "") return false;
    if (pattern.endsWith("*")) return lower.startsWith(pattern.slice(0, -1));
    return lower === pattern;
  });
}

export interface DeterministicPolicy {
  deniedTools: readonly string[];
}

export function evaluateDeterministic(
  action: GuardAction,
  policy: DeterministicPolicy,
): GuardDecision | null {
  if (matchesTool(action.tool, policy.deniedTools)) {
    return {
      verdict: "deny",
      category: "policy",
      reason: `Tool ${action.tool} is denied by policy`,
      source: "deterministic",
    };
  }

  let serialised = "";
  try {
    serialised = JSON.stringify(action.input);
  } catch {
    serialised = String(action.input);
  }
  const credentialKinds = detectKinds(serialised);
  if (credentialKinds.length > 0) {
    return {
      verdict: "deny",
      category: "credential",
      reason: `Known credential pattern detected: ${credentialKinds.join(", ")}`,
      source: "deterministic",
    };
  }

  const commands = collectCommandStrings(action.input);
  for (const command of commands) {
    for (const prohibited of PROHIBITED) {
      if (prohibited.pattern.test(command)) {
        return {
          verdict: "deny",
          category: "prohibited-operation",
          reason: `Prohibited operation: ${prohibited.label}`,
          source: "deterministic",
        };
      }
    }
  }

  return null;
}

function detectKinds(text: string): string[] {
  return detectCredentialKinds(text);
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

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export interface GuardAuditRecord {
  timestamp: string;
  tool: string;
  action_hash: string;
  verdict: GuardVerdict;
  category: GuardCategory;
  reason: string;
  source: string;
  enforce: boolean;
  plan_path: string | null;
  plan_ref: string | null;
  plan_revision: string | null;
  plan_drift: boolean | null;
  client?: string;
}

export function auditRecord(input: {
  action: GuardAction;
  decision: GuardDecision;
  enforce: boolean;
  plan?: PinnedPlan;
  client?: string;
  timestamp: string;
}): GuardAuditRecord {
  const hash = createHash("sha256")
    .update(`${input.action.tool}\u0000${safeJson(input.action.input)}`)
    .digest("hex");
  return {
    timestamp: input.timestamp,
    tool: input.action.tool,
    action_hash: hash,
    verdict: input.decision.verdict,
    category: input.decision.category,
    reason: redactText(input.decision.reason),
    source: input.decision.source,
    enforce: input.enforce,
    plan_path: input.plan?.path ?? null,
    plan_ref: input.plan?.ref ?? null,
    plan_revision: input.plan?.revision ?? null,
    plan_drift: input.plan?.workingTreeDiffers ?? null,
    ...(input.client === undefined ? {} : { client: input.client }),
  };
}
