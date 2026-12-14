import { resolve } from "node:path";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { isDelegateAgent, type DelegateAgent } from "../domain/delegation/index.js";
import {
  ClaudeLifecycle,
  formatUsageLine,
  type ClaudeStopInput,
  type ClaudeUsageInput,
  type LifecycleCheckpoint,
} from "../domain/lifecycle/index.js";
import { isRecord } from "./support.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

/**
 * Claude sends the session cwd in the hook payload. Prefer that over the
 * process cwd because hooks can be launched by the client from another folder.
 */
function hookRepo(
  execution: CommandExecution,
  requested: string | undefined,
  payload: Record<string, unknown>,
): string {
  const candidate = requested ?? (typeof payload.cwd === "string" ? payload.cwd : undefined);
  return candidate === undefined ? execution.cwd : resolve(execution.cwd, candidate);
}

async function readHookPayload(execution: CommandExecution): Promise<Record<string, unknown>> {
  const raw = await execution.input.readAll(execution.signal);
  if (raw.trim() === "") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) throw new Error("not an object");
    return parsed;
  } catch {
    throw new InputError("hook-input", "The hook input is not a valid JSON object");
  }
}

export class ClaudeStopCommand implements Command {
  readonly path = ["lifecycle", "claude-stop"] as const;
  readonly summary = "Claude Code StopFailure hook: save a checkpoint and optionally continue with another agent.";
  readonly usage = "wa lifecycle claude-stop [--fallback-agent codex|claude] [--write] [--repo PATH]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "fallback-agent", type: "string", description: "Continue with this agent when the transcript is readable", valueName: "name" },
    { name: "write", type: "boolean", description: "Allow the fallback agent to edit the project" },
    { name: "repo", type: "string", description: "Checkout to capture", valueName: "path" },
  ];

  constructor(private readonly lifecycle: ClaudeLifecycle) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const payload = await readHookPayload(execution);
    const fallbackValue = options.string("fallback-agent");
    if (fallbackValue !== undefined && !isDelegateAgent(fallbackValue)) {
      throw new UsageError("--fallback-agent must be codex or claude");
    }
    const fallbackAgent: DelegateAgent | undefined =
      fallbackValue === undefined ? undefined : fallbackValue;
    let result: LifecycleCheckpoint;
    try {
      result = await this.lifecycle.stop(payload as ClaudeStopInput, {
        repo: hookRepo(execution, options.string("repo"), payload),
        write: options.boolean("write"),
        ...(fallbackAgent === undefined ? {} : { fallbackAgent }),
        signal: execution.signal,
      });
    } catch (error) {
      // A StopFailure hook must not turn a recoverable turn into a hard failure.
      execution.output.diagnostic(
        `wa lifecycle claude-stop: ${error instanceof Error ? error.message : "checkpoint failed"}`,
      );
      if (options.boolean("json")) {
        execution.output.json({
          schema_version: 1,
          checkpointed: false,
          error: error instanceof Error ? error.message : "checkpoint failed",
        });
      }
      return 0;
    }

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        checkpointed: !result.alreadyCheckpointed,
        already_checkpointed: result.alreadyCheckpointed,
        directory: result.directory,
        handoff: result.handoffPath === "" ? null : result.handoffPath,
        fallback: result.fallback,
        fallback_skipped: result.fallbackSkipped,
      });
    } else if (result.alreadyCheckpointed) {
      execution.output.writeLine("Checkpoint already saved for this session.");
    } else {
      execution.output.writeLine(`Checkpoint: ${result.handoffPath}`);
      if (result.fallbackSkipped !== null) execution.output.diagnostic(result.fallbackSkipped);
      if (result.fallback !== null) {
        execution.output.writeLine(
          `Fallback ${result.fallback.agent} exited ${result.fallback.exitCode}; result: ${result.fallback.resultPath}`,
        );
      }
    }
    return 0;
  }
}

export class ClaudeUsageCommand implements Command {
  readonly path = ["lifecycle", "claude-usage"] as const;
  readonly summary = "Claude Code status-line hook: checkpoint once when five-hour usage crosses a threshold.";
  readonly usage = "wa lifecycle claude-usage [--threshold 90] [--repo PATH]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "threshold", type: "number", description: "Five-hour usage percentage that triggers a checkpoint", valueName: "N", default: 90 },
    { name: "repo", type: "string", description: "Checkout to capture", valueName: "path" },
  ];

  constructor(private readonly lifecycle: ClaudeLifecycle) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const threshold = options.number("threshold") ?? 90;
    if (threshold < 0 || threshold > 100) throw new UsageError("--threshold must be between 0 and 100");
    const payload = await readHookPayload(execution);

    try {
      const result = await this.lifecycle.usage(payload as ClaudeUsageInput, {
        threshold,
        repo: hookRepo(execution, options.string("repo"), payload),
        signal: execution.signal,
      });
      if (options.boolean("json")) {
        execution.output.json({
          schema_version: 1,
          percentage: result.percentage,
          resets_at: result.resetsAt,
          checkpointed: result.checkpoint !== null,
          already_checkpointed: result.alreadyCheckpointed,
          checkpoint: result.checkpoint,
        });
      } else {
        execution.output.writeLine(
          formatUsageLine(result.percentage, result.resetsAt, result.checkpoint !== null),
        );
      }
    } catch (error) {
      // A status-line hook must still render something useful.
      execution.output.diagnostic(
        `wa lifecycle claude-usage: ${error instanceof Error ? error.message : "checkpoint failed"}`,
      );
      if (!options.boolean("json")) execution.output.writeLine("wa: usage checkpoint unavailable");
    }
    return 0;
  }
}
