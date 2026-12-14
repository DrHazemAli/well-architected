import { resolve } from "node:path";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import {
  isDelegateAgent,
  type DelegateAgent,
  type DelegateRunSummary,
  type Delegator,
} from "../domain/delegation/index.js";
import { readTextArtifact } from "./support.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

export class DelegateCommand implements Command {
  readonly path = ["delegate"] as const;
  readonly summary = "Run a task with an installed coding agent, read-only unless --write is set.";
  readonly usage = "wa delegate --agent codex|claude [--write] [--handoff FILE] [--fallback-agent NAME] <task>";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "agent", type: "string", description: "Delegation agent: codex or claude", valueName: "name" },
    { name: "fallback-agent", type: "string", description: "Agent to try after a usage limit", valueName: "name" },
    { name: "task-file", type: "string", description: "Read the task from a file, or - for stdin", valueName: "file" },
    { name: "write", type: "boolean", description: "Allow project edits" },
    { name: "handoff", type: "string", description: "Append a handoff report to the task", valueName: "file" },
    { name: "handoff-on-limit", type: "boolean", description: "Save an offline checkpoint on a usage-limit signal" },
    { name: "repo", type: "string", description: "Checkout the agent runs in", valueName: "path" },
  ];

  constructor(private readonly delegator: Delegator) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags });
    const task = await this.readTask(options, execution);
    const agentValue = options.string("agent") ?? execution.env.get("WA_DELEGATE_AGENT");
    if (agentValue === undefined || !isDelegateAgent(agentValue)) {
      throw new UsageError(
        "Choose --agent codex or --agent claude, or set WA_DELEGATE_AGENT",
      );
    }
    const fallbackValue = options.string("fallback-agent");
    if (fallbackValue !== undefined && !isDelegateAgent(fallbackValue)) {
      throw new UsageError("--fallback-agent must be codex or claude");
    }
    const fallbackAgent: DelegateAgent | undefined = fallbackValue;

    const repo = resolve(execution.cwd, options.string("repo") ?? ".");
    const stat = await execution.files.stat(repo).catch(() => null);
    if (stat === null || !stat.isDirectory) {
      throw new InputError("repo", `${repo} is not a readable directory`);
    }
    const handoffPath = options.string("handoff") === undefined
      ? undefined
      : resolve(execution.cwd, options.string("handoff") ?? "");

    let stdout = "";
    let stderr = "";
    const summary = await this.delegator.delegate({
      agent: agentValue,
      repo,
      task,
      write: options.boolean("write"),
      handoffOnLimit: options.boolean("handoff-on-limit") || fallbackAgent !== undefined,
      ...(handoffPath === undefined ? {} : { handoffPath }),
      ...(fallbackAgent === undefined ? {} : { fallbackAgent }),
      signal: execution.signal,
      ...(options.boolean("json")
        ? {}
        : {
            onStdout: (chunk: string): void => {
              stdout += chunk;
              execution.output.write(chunk);
            },
            onStderr: (chunk: string): void => {
              stderr += chunk;
              execution.output.stderr.write(chunk);
            },
          }),
    });

    const exitCode = summary.fallback?.exitCode ?? summary.exitCode;
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        run: toJson(summary),
        exit_code: exitCode,
      });
    } else {
      if (summary.quotaLimited) {
        execution.output.diagnostic("The agent reported a usage limit.");
      }
      if (summary.checkpoint !== null) {
        execution.output.diagnostic(`Checkpoint: ${summary.checkpoint.handoffPath}`);
      }
      if (summary.fallback !== null) {
        execution.output.diagnostic(
          `Fallback ${summary.fallback.agent} exited ${summary.fallback.exitCode}.`,
        );
      }
      if (stderr === "" && summary.stderr !== "") {
        execution.output.stderr.write(summary.stderr);
      }
    }
    return normalizeExit(exitCode);
  }

  private async readTask(
    options: ReturnType<typeof parseOptions>,
    execution: CommandExecution,
  ): Promise<string> {
    const taskFile = options.string("task-file");
    if (taskFile !== undefined && options.positionals.length > 0) {
      throw new UsageError("Pass a task argument or --task-file, not both");
    }
    if (taskFile !== undefined) {
      const text = await readTextArtifact(
        execution.files,
        execution.input,
        taskFile,
        execution.cwd,
        execution.signal,
      );
      if (text.trim() === "") throw new UsageError("The task file is empty");
      return text.trim();
    }
    const positional = options.positionals.join(" ").trim();
    if (positional === "-") {
      const text = await execution.input.readAll(execution.signal);
      if (text.trim() === "") throw new UsageError("No task was provided on stdin");
      return text.trim();
    }
    if (positional === "") throw new UsageError("Provide a task argument or --task-file");
    return positional;
  }
}

function toJson(summary: DelegateRunSummary): Record<string, unknown> {
  return {
    agent: summary.agent,
    write: summary.write,
    exit_code: summary.exitCode,
    stdout: summary.stdout,
    stderr: summary.stderr,
    quota_limited: summary.quotaLimited,
    checkpoint: summary.checkpoint,
    fallback: summary.fallback === null ? null : toJson(summary.fallback),
  };
}

function normalizeExit(code: number): number {
  if (code === 0) return 0;
  if (code === 130) return 130;
  return 1;
}
