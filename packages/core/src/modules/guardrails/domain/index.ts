import { isRecord } from "../../../kernel/values.js";
import { sha256Hex } from "../../../kernel/hash.js";
import { detectCredentialKinds, redactText } from "../../../kernel/text.js";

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
  const credentialKinds = detectCredentialKinds(serialised);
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

export function safeJson(value: unknown): string {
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
  const hash = sha256Hex(`${input.action.tool}\u0000${safeJson(input.action.input)}`);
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
