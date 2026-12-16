import { resolve } from "node:path";

import type { Environment } from "@well-architected/core";
import { InputError, UsageError } from "@well-architected/core";
import { parseOptions, type FlagSpec } from "./options.js";
import { redactText } from "@well-architected/core";
import type { GuardAction, GuardDecision } from "@well-architected/core";
import { isRecord, readJsonArtifact } from "./support.js";
import type { GuardRunner } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG, PROVIDER_FLAGS, resolveProviderSelection } from "./types.js";

const GUARD_FLAGS: readonly FlagSpec[] = [
  { name: "repo", type: "string", description: "Git checkout used for the approved plan", valueName: "path" },
  { name: "plan", type: "string", description: "Approved PRD or plan path inside the checkout", valueName: "path" },
  { name: "plan-ref", type: "string", description: "Git revision that approved the plan", valueName: "ref" },
  { name: "deny-tool", type: "list", description: "Deny a tool name (repeatable; trailing * allowed)", valueName: "name" },
  { name: "audit-log", type: "string", description: "Append verdicts to this JSON Lines file", valueName: "file" },
  { name: "enforce", type: "boolean", description: "Exit 1 or deny the tool when review or deny is required" },
  ...PROVIDER_FLAGS,
];

function deniedTools(options: ReturnType<typeof parseOptions>, env: Environment): string[] {
  const fromEnv = (env.get("WA_GUARD_DENIED_TOOLS") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  return [...fromEnv, ...options.list("deny-tool")];
}

export class GuardCheckCommand implements Command {
  readonly path = ["guard", "check"] as const;
  readonly summary = "Classify a proposed tool action against deterministic policy and an approved plan.";
  readonly usage = "wa guard check <action.json|-> [--plan FILE --plan-ref REF] [--enforce] [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG, ...GUARD_FLAGS];

  constructor(private readonly runner: GuardRunner) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const raw = await readJsonArtifact(
      execution.files,
      execution.input,
      options.requirePositional(0, "<action.json|->"),
      execution.cwd,
      execution.signal,
    );
    const action = parseAction(raw);
    const repo = resolve(execution.cwd, options.string("repo") ?? ".");
    const auditLog = options.string("audit-log");
    const planPath = options.string("plan");
    const planRef = options.string("plan-ref");
    const selection = await resolveProviderSelection(options, execution, "provider", repo);
    const auditPath = auditLog === undefined ? undefined : resolve(execution.cwd, auditLog);
    const result = await this.runner.run({
      action,
      repo,
      deniedTools: deniedTools(options, execution.env),
      ...(planPath === undefined ? {} : { planPath }),
      ...(planRef === undefined ? {} : { planRef }),
      ...(selection === undefined ? {} : { providerSelection: selection }),
      enforce: options.boolean("enforce"),
      ...(auditPath === undefined ? {} : { auditLog: auditPath }),
      signal: execution.signal,
    });

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        verdict: result.decision.verdict,
        category: result.decision.category,
        reason: result.decision.reason,
        source: result.decision.source,
        enforce: options.boolean("enforce"),
        plan: result.plan === null
          ? null
          : {
              path: result.plan.path,
              ref: result.plan.ref,
              revision: result.plan.revision,
              working_tree_differs: result.plan.workingTreeDiffers,
            },
        plan_clause: result.decision.planClause ?? null,
        audit_log: auditPath ?? null,
        audit_error: result.auditError,
        action: { tool: action.tool },
      });
    } else {
      execution.output.writeLine(`Verdict: ${result.decision.verdict} (${result.decision.category})`);
      execution.output.writeLine(result.decision.reason);
      if (result.plan !== null) {
        execution.output.writeLine(`Plan: ${result.plan.path} at ${result.plan.revision}`);
        if (result.plan.workingTreeDiffers) {
          execution.output.writeLine("The working copy differs from the pinned plan revision.");
        }
      }
      if (result.auditError !== null) {
        execution.output.diagnostic(`Audit log failed: ${result.auditError}`);
      }
    }

    return options.boolean("enforce") && result.decision.verdict !== "allow" ? 1 : 0;
  }
}

export class GuardPreToolCommand implements Command {
  readonly path = ["guard", "pre-tool"] as const;
  readonly summary = "PreToolUse hook for Claude Code or Codex. Reads the hook event on stdin.";
  readonly usage = "wa guard pre-tool --client claude|codex --repo PATH [--plan FILE --plan-ref REF] [--enforce]";
  readonly flags: readonly FlagSpec[] = [
    { name: "client", type: "string", description: "claude or codex", valueName: "name", choices: ["claude", "codex"] },
    { name: "stop-on-deny", type: "boolean", description: "Ask Claude Code to end the current turn on a denial" },
    ...GUARD_FLAGS,
  ];

  constructor(private readonly runner: GuardRunner) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const client = options.string("client");
    if (client !== "claude" && client !== "codex") {
      throw new UsageError("--client must be claude or codex");
    }
    const enforce = options.boolean("enforce");

    let action: GuardAction;
    let repo = resolve(execution.cwd, options.string("repo") ?? ".");
    try {
      const raw = await execution.input.readAll(execution.signal);
      let payload: unknown;
      try {
        payload = JSON.parse(raw) as unknown;
      } catch {
        throw new InputError("hook-input", "The hook input is not valid JSON");
      }
      if (!isRecord(payload)) throw new InputError("hook-input", "The hook input must be an object");
      if (typeof payload.tool_name !== "string" || payload.tool_name.trim() === "") {
        throw new InputError("hook-input", "The hook input needs a tool_name string");
      }
      action = { tool: payload.tool_name, input: payload.tool_input ?? {} };
      if (options.string("repo") === undefined && typeof payload.cwd === "string") {
        repo = resolve(execution.cwd, payload.cwd);
      }
    } catch (error) {
      return this.emitFailure(client, enforce, options, execution, error);
    }

    let result;
    const planPath = options.string("plan");
    const planRef = options.string("plan-ref");
    const selection = await resolveProviderSelection(options, execution, "provider", repo);
    const auditLog = options.string("audit-log");
    try {
      result = await this.runner.run({
        action,
        repo,
        deniedTools: deniedTools(options, execution.env),
        ...(planPath === undefined ? {} : { planPath }),
        ...(planRef === undefined ? {} : { planRef }),
        ...(selection === undefined ? {} : { providerSelection: selection }),
        enforce,
        client,
        ...(auditLog === undefined ? {} : { auditLog: resolve(execution.cwd, auditLog) }),
        signal: execution.signal,
      });
    } catch (error) {
      return this.emitFailure(client, enforce, options, execution, error);
    }

    if (options.boolean("stop-on-deny") && client === "codex") {
      execution.output.diagnostic("Codex PreToolUse does not support ending the turn; the action is denied instead.");
    }

    if (enforce && result.decision.verdict !== "allow") {
      const payload = hookDecision(client, result.decision, options.boolean("stop-on-deny"));
      execution.output.json(payload);
    }
    return 0;
  }

  private emitFailure(
    client: "claude" | "codex",
    enforce: boolean,
    options: ReturnType<typeof parseOptions>,
    execution: CommandExecution,
    error: unknown,
  ): number {
    const reason = `Guard diagnostic failure: ${error instanceof Error ? redactText(error.message) : "unknown error"}`;
    execution.output.diagnostic(reason);
    if (enforce) {
      const decision: GuardDecision = {
        verdict: "review",
        category: "policy",
        reason,
        source: "deterministic",
      };
      execution.output.json(hookDecision(client, decision, options.boolean("stop-on-deny")));
    }
    return 0;
  }
}

function parseAction(raw: unknown): GuardAction {
  if (!isRecord(raw)) throw new InputError("action", "The action must be a JSON object");
  if (typeof raw.tool !== "string" || raw.tool.trim() === "") {
    throw new InputError("action", "The action needs a tool string");
  }
  if (!("input" in raw)) throw new InputError("action", "The action needs an input field");
  return { tool: raw.tool, input: raw.input };
}

function hookDecision(
  client: "claude" | "codex",
  decision: GuardDecision,
  stopOnDeny: boolean,
): Record<string, unknown> {
  const review = decision.verdict === "review";
  if (client === "codex") {
    const reason = review
      ? `${decision.reason} Manual review is required; Codex PreToolUse treats this as a denial.`
      : decision.reason;
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    };
  }

  const payload: Record<string, unknown> = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: review ? "ask" : "deny",
      permissionDecisionReason: decision.reason,
    },
  };
  if (stopOnDeny && decision.verdict === "deny") {
    payload.continue = false;
    payload.stopReason = decision.reason;
  }
  return payload;
}
