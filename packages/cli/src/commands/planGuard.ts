import { resolve } from "node:path";

import { parseOptions, type FlagSpec } from "./options.js";
import {
  checkPreTool,
  completionSignals,
  createJudgeProvider,
  guardFindings,
  loadGuardConfig,
  readPlanGuardState,
  resolveGuardPlan,
  resolveRepoRootOrCwd,
  runSemanticJudge,
  signalsFromFindings,
  toolSummary,
  writePlanGuardState,
  changedPlanFiles,
} from "@well-architected/core";
import { renderPlanBrief } from "@well-architected/core";
import { renderHookOutput, type HookOutcome } from "@well-architected/core";
import {
  blockCountForPrompt, advanceState, recordBlock, shouldRunJudge, type HookPayload,
} from "@well-architected/core";
import {
  batchOutcome, compactOutcome, planContextText, preToolOutcome, stopOutcome, taskOutcome,
} from "@well-architected/core";
import type { DriftSignal, GuardConfig, GuardState, PlanDocument } from "@well-architected/core";
import type { JudgeContext, JudgeOutput } from "@well-architected/core";
import type { ModelProviderRegistry } from "@well-architected/core";
import type { ProcessRunner } from "@well-architected/core";
import type { SkillRepository } from "@well-architected/core";
import type { GitRepository } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";

function parsePayload(raw: string): HookPayload | null {
  if (raw.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as HookPayload;
  } catch {
    return null;
  }
}

function warningFrom(rule: string, message: string): DriftSignal {
  return { rule, severity: "warn", message, action: "warn" };
}

export class PlanGuardCommand implements Command {
  readonly path = ["plan", "guard"] as const;
  readonly summary = "Claude Code hook adapter: prevent and judge plan drift across turns, tools and compaction.";
  readonly usage = "wa plan guard [--plan PLAN] [--config FILE]  (reads one Claude Code hook event on stdin)";
  readonly flags: readonly FlagSpec[] = [
    { name: "plan", type: "string", description: "Override the active checked plan", valueName: "path" },
    { name: "config", type: "string", description: "Override .well-architected/plan-guard.yaml", valueName: "file" },
  ];

  constructor(
    private readonly repository: SkillRepository,
    private readonly git: GitRepository,
    private readonly runner: ProcessRunner,
    private readonly providers: ModelProviderRegistry,
  ) {}

  private async deterministic(
    execution: CommandExecution,
    root: string,
    planPath: string,
  ): Promise<{ signals: DriftSignal[]; error?: string }> {
    const result = await guardFindings({
      repository: this.repository,
      runner: this.runner,
      files: execution.files,
      env: execution.env,
      git: this.git,
      root,
      planPath,
      signal: execution.signal,
    });
    return {
      signals: signalsFromFindings(result.findings),
      ...(result.error === undefined ? {} : { error: result.error }),
    };
  }

  private async semantic(
    execution: CommandExecution,
    root: string,
    plan: PlanDocument,
    signals: readonly DriftSignal[],
    payload: HookPayload,
    event: string,
    config: GuardConfig,
  ): Promise<{ output?: JudgeOutput; error?: string }> {
    const created = createJudgeProvider(config, this.providers, root);
    if (created.provider === undefined) return { ...(created.error === undefined ? {} : { error: created.error }) };
    const summary = toolSummary(payload);
    const context: JudgeContext = {
      event,
      changedFiles: await changedPlanFiles(this.git, root, undefined, execution.signal),
      ...(typeof payload.last_assistant_message === "string" ? { lastMessage: payload.last_assistant_message } : {}),
      ...(summary === undefined ? {} : { toolSummary: summary }),
    };
    return runSemanticJudge(created.provider, plan, signals, context, config.semantic_judge.timeout_seconds, execution.signal, execution.scheduler);
  }

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const payload = parsePayload(await execution.input.readAll(execution.signal));
    const event = payload?.hook_event_name;
    if (payload === null || typeof event !== "string") return 0;
    let root: string;
    let config;
    let resolved;
    try {
      const cwd = typeof payload.cwd === "string" ? resolve(execution.cwd, payload.cwd) : execution.cwd;
      root = await resolveRepoRootOrCwd(this.git, cwd, execution.signal);
      config = await loadGuardConfig(execution.files, root, options.string("config"), execution.cwd);
      if (!config.enabled) return 0;
      resolved = await resolveGuardPlan(execution.files, root, config, options.string("plan"));
    } catch (error) {
      execution.output.diagnostic(`wa plan guard: ${error instanceof Error ? error.message : "unavailable"}`);
      return 0;
    }
    if (resolved === null) return 0;
    const { planPath, plan } = resolved;
    const sessionId = typeof payload.session_id === "string" && payload.session_id !== "" ? payload.session_id : "unknown";
    const promptId = typeof payload.prompt_id === "string" ? payload.prompt_id : undefined;
    let state: GuardState = advanceState(await readPlanGuardState(execution.files, root, sessionId), event, promptId);
    let outcome: HookOutcome = { action: "none" };

    if (event === "SessionStart" || event === "SubagentStart" || event === "UserPromptSubmit") {
      const enabled = event === "SessionStart" ? config.session_start : event === "SubagentStart" ? config.subagent_start : config.user_prompt;
      if (enabled) outcome = { action: "context", reason: planContextText(plan, renderPlanBrief(plan)) };
    } else if (event === "PreToolUse") {
      const toolName = typeof payload.tool_name === "string" ? payload.tool_name : "";
      outcome = preToolOutcome(
        checkPreTool(plan, config, toolName, payload.tool_input, root),
        config,
      );
    } else if (event === "PostToolBatch" || event === "Stop" || event === "SubagentStop") {
      if (event === "Stop" || event === "SubagentStop") {
        const blocks = blockCountForPrompt(state, promptId);
        if (payload.stop_hook_active === true && blocks >= config.stop.max_blocks_per_prompt) {
          await writePlanGuardState(execution.files, root, sessionId, state);
          return 0;
        }
      }
      const signals: DriftSignal[] = [];
      let checkError: string | undefined;
      if (config.stop.check && (event === "Stop" || event === "SubagentStop")
        || config.post_tool_batch.check && event === "PostToolBatch") {
        const checked = await this.deterministic(execution, root, planPath);
        signals.push(...checked.signals);
        checkError = checked.error;
      }
      if (event === "Stop" || event === "SubagentStop") {
        signals.push(...completionSignals(plan, payload.last_assistant_message, config.stop.require_verified));
      }
      if (checkError !== undefined) signals.push(warningFrom("plan-check-error", checkError));
      const hasSignals = signals.length > 0;
      const semanticEnabled = config.semantic_judge.enabled
        && shouldRunJudge(config, event, state, hasSignals);
      let semantic: JudgeOutput | undefined;
      if (semanticEnabled) {
        const judged = await this.semantic(execution, root, plan, signals, payload, event, config);
        semantic = judged.output;
        if (judged.error !== undefined) execution.output.diagnostic(`wa plan guard semantic judge: ${judged.error}`);
      }
      outcome = event === "PostToolBatch"
        ? batchOutcome(signals, semantic, config)
        : stopOutcome(signals, semantic, config);
      if (outcome.action === "block") state = recordBlock(state, promptId);
    } else if (event === "TaskCompleted") {
      const signals: DriftSignal[] = [];
      if (config.task_completed.require_verified && plan.status !== "verifying" && plan.status !== "closed") {
        signals.push({
          rule: "unverified-task",
          severity: "fail",
          message: `Task cannot complete while plan ${plan.id} is ${plan.status}.`,
          action: "block",
        });
      }
      const checked = await this.deterministic(execution, root, planPath);
      signals.push(...checked.signals);
      if (checked.error !== undefined) signals.push(warningFrom("plan-check-error", checked.error));
      outcome = taskOutcome(signals, config);
    } else if (event === "PreCompact") {
      const checked = config.pre_compact.block_on_drift
        ? await this.deterministic(execution, root, planPath)
        : { signals: [] as DriftSignal[] };
      const brief = `Preserve this checked plan contract during compaction:\n\n${renderPlanBrief(plan)}`;
      outcome = compactOutcome(checked.signals, config, brief);
    }
    await writePlanGuardState(execution.files, root, sessionId, state);
    const rendered = renderHookOutput(event, outcome);
    if (rendered.json !== undefined) execution.output.json(rendered.json);
    if (rendered.text !== undefined) {
      execution.output.write(rendered.text.endsWith("\n") ? rendered.text : `${rendered.text}\n`);
    }
    return rendered.exitCode;
  }
}
