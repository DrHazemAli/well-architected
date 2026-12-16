import { isAbsolute, relative, resolve, sep } from "node:path";

import { globToRegExp, normalizePath } from "../gate/index.js";
import type { CheckFinding, DriftSignal, GuardConfig, PlanDocument } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function repoRelative(root: string, path: string): string | null {
  const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
  const rel = relative(root, absolute);
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) return null;
  return rel.split(sep).join("/");
}

function pathMatches(path: string, pattern: string): boolean {
  const normalized = normalizePath(pattern);
  if (/[*?]/.test(normalized)) return globToRegExp(normalized).test(path);
  return path === normalized || path.startsWith(`${normalized.replace(/\/$/, "")}/`);
}

export function isManagedPath(path: string): boolean {
  return [
    ".well-architected/plans/",
    ".well-architected/proofs/",
    ".wa-cache/",
    ".claude/",
  ].some((prefix) => path === prefix.replace(/\/$/, "") || path.startsWith(prefix));
}

function filePathFromToolInput(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;
  for (const key of ["file_path", "filePath", "notebook_path", "path"]) {
    if (typeof input[key] === "string" && input[key].trim() !== "") return input[key] as string;
  }
  return undefined;
}

function planFileForPath(plan: PlanDocument, path: string) {
  return plan.files.find((file) => pathMatches(path, file.path));
}

function preToolAction(config: GuardConfig, key: "out_of_scope" | "dependency_change" | "test_deletion"): "deny" | "ask" | "warn" | null {
  const choice = config.pre_tool[key];
  if (choice === "off") return null;
  if (config.mode === "warn") return "warn";
  return choice;
}

const DEPENDENCY_RE = /\b(?:npm|pnpm|yarn)\s+(?:add|install)\b|\bpip3?\s+install\b|\bpoetry\s+add\b|\bcargo\s+add\b|\bgo\s+get\b|\bdotnet\s+add\s+package\b/;
const TEST_DELETE_RE = /\b(?:rm|git\s+rm)\b[^\n;&|]*\b(?:test|tests|spec|specs)\b/i;
const MANIFEST_NAMES = ["package.json", "package-lock.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "*.csproj"];

function signalWith(
  base: Omit<DriftSignal, "action">,
  action: NonNullable<DriftSignal["action"]> | null,
): DriftSignal {
  const signal: DriftSignal = { ...base };
  if (action !== null) signal.action = action;
  return signal;
}

export function checkPreTool(
  plan: PlanDocument,
  config: GuardConfig,
  toolName: string,
  toolInput: unknown,
  root: string,
): DriftSignal[] {
  const signals: DriftSignal[] = [];
  const fileTool = ["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(toolName);
  if (fileTool) {
    const rawPath = filePathFromToolInput(toolInput);
    if (rawPath === undefined) return signals;
    const path = repoRelative(root, rawPath);
    if (path === null) {
      return [signalWith({
        rule: "outside-project",
        severity: "fail",
        message: `Refusing to edit outside the project: ${rawPath}`,
      }, preToolAction(config, "out_of_scope"))];
    }
    if (isManagedPath(path)) return signals;
    if (config.pre_tool.protected_paths.some((pattern) => pathMatches(path, pattern))) {
      return [signalWith({
        rule: "protected-path",
        severity: "fail",
        message: `Protected path requires an explicit decision/exception: ${path}`,
        locator: path,
      }, preToolAction(config, "out_of_scope"))];
    }
    const declared = planFileForPath(plan, path);
    if (declared === undefined) {
      signals.push(signalWith({
        rule: "out-of-plan-file",
        severity: "fail",
        message: `File is not declared in plan ${plan.id}: ${path}`,
        locator: path,
      }, preToolAction(config, "out_of_scope")));
    } else if (declared.change === "remove") {
      signals.push(signalWith({
        rule: "retired-path-edit",
        severity: "fail",
        message: `Plan retires this path; delete or replace it through the plan: ${path}`,
        locator: path,
      }, preToolAction(config, "out_of_scope")));
    }
    return signals;
  }
  if (toolName === "Bash") {
    const command = isRecord(toolInput) && typeof toolInput.command === "string" ? toolInput.command : "";
    if (command === "") return signals;
    if (config.pre_tool.dependency_change !== "off" && DEPENDENCY_RE.test(command)) {
      const declaresManifest = plan.files.some((file) => MANIFEST_NAMES.some((name) => pathMatches(file.path, name)));
      if (!declaresManifest) {
        signals.push(signalWith({
          rule: "dependency-change",
          severity: "fail",
          message: "Dependency change command is not declared in the plan files.",
          locator: "Bash",
        }, preToolAction(config, "dependency_change")));
      }
    }
    if (config.pre_tool.test_deletion !== "off" && TEST_DELETE_RE.test(command)) {
      const declaresTestRemoval = plan.files.some((file) => file.change === "remove" && /\b(?:test|tests|spec|specs)\b/i.test(file.path));
      if (!declaresTestRemoval) {
        signals.push(signalWith({
          rule: "test-deletion",
          severity: "fail",
          message: "Test deletion is not declared as a removal in the plan.",
          locator: "Bash",
        }, preToolAction(config, "test_deletion")));
      }
    }
  }
  return signals;
}

export function completionSignals(plan: PlanDocument, lastMessage: string | undefined, requireVerified: boolean): DriftSignal[] {
  if (!requireVerified || lastMessage === undefined) return [];
  if (!/\b(?:done|complete|completed|finished|implemented|ready|merged|passed)\b/i.test(lastMessage)) return [];
  if (plan.status === "verifying" || plan.status === "closed") return [];
  return [{
    rule: "unverified-completion",
    severity: "fail",
    message: `The turn claims completion while plan ${plan.id} is ${plan.status}; verify the plan before completion.`,
    locator: `plan:${plan.id}`,
    action: "block",
  }];
}

const PROOF_RULES = new Set([
  "unverified-proof", "missing-proof-artifact", "invalid-proof-artifact", "artifact-tampered",
  "stale-evidence", "proof-failed", "untraced-target", "unknown-proof",
]);

export function signalsFromFindings(findings: readonly CheckFinding[]): DriftSignal[] {
  return findings.map((finding) => ({
    rule: finding.rule,
    severity: "fail",
    message: finding.message,
    locator: finding.locator,
  }));
}

export function assessmentStatus(signals: readonly DriftSignal[]): "aligned" | "drifting" | "off_track" | "needs-evidence" {
  if (signals.length === 0) return "aligned";
  return signals.some((signal) => PROOF_RULES.has(signal.rule)) ? "needs-evidence" : "off_track";
}
