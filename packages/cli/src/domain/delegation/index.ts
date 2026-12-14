import { redactText, truncateBytes } from "../../core/text.js";
import type { Clock } from "../../core/clock.js";
import { CheckFailure, InputError } from "../../core/errors.js";
import type { FileStore } from "../../core/files.js";
import type { ProcessResult, ProcessRunner } from "../../infrastructure/process/NodeProcessRunner.js";
import {
  HandoffCapturer,
  renderHandoffMarkdown,
  type HandoffCapture,
} from "../handoff/index.js";

export const DELEGATE_AGENTS = ["codex", "claude"] as const;
export type DelegateAgent = (typeof DELEGATE_AGENTS)[number];

export function isDelegateAgent(value: string): value is DelegateAgent {
  return (DELEGATE_AGENTS as readonly string[]).includes(value);
}

export interface RecoverySink {
  readonly rootDir: string;
  sessionDirectory(label: string, session: string): string;
  createDirectory(label: string, session?: string): Promise<string>;
  writeCheckpoint(
    directory: string,
    markdown: string,
    meta: Record<string, unknown>,
  ): Promise<{ directory: string; handoffPath: string; metaPath: string }>;
  writeResult(directory: string, result: Record<string, unknown>): Promise<string>;
}

export interface DelegateOptions {
  agent: DelegateAgent;
  repo: string;
  task: string;
  write: boolean;
  handoffPath?: string;
  handoffOnLimit: boolean;
  fallbackAgent?: DelegateAgent;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface DelegateRunSummary {
  agent: string;
  write: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  quotaLimited: boolean;
  checkpoint: { directory: string; handoffPath: string } | null;
  fallback: DelegateRunSummary | null;
}

const QUOTA_SIGNALS: readonly RegExp[] = [
  /\busage limit\b/i,
  /\brate[ -]?limit(?:ed|ing)?\b/i,
  /\bquota\b/i,
  /\b429\b/,
  /\btoo many requests\b/i,
  /\bcredit balance\b/i,
  /\binsufficient[_-]quota\b/i,
  /\blimit reached\b/i,
  /\bweekly limit\b/i,
  /\b5-hour limit\b/i,
];

export function detectQuotaLimit(output: string): boolean {
  return QUOTA_SIGNALS.some((pattern) => pattern.test(output));
}

export class Delegator {
  constructor(
    private readonly runner: ProcessRunner,
    private readonly files: FileStore,
    private readonly capturer: HandoffCapturer,
    private readonly recovery: RecoverySink,
    private readonly clock: Clock,
  ) {}

  async delegate(options: DelegateOptions): Promise<DelegateRunSummary> {
    const task = await this.assembleTask(options.task, options.handoffPath);
    const first = await this.runAgent(options.agent, options.repo, task, options);
    const quotaLimited = detectQuotaLimit(`${first.stdout}\n${first.stderr}`);
    let checkpoint: { directory: string; handoffPath: string } | null = null;

    if (quotaLimited && (options.handoffOnLimit || options.fallbackAgent !== undefined)) {
      checkpoint = await this.checkpoint(options, task, first);
    }

    let fallback: DelegateRunSummary | null = null;
    if (quotaLimited && options.fallbackAgent !== undefined) {
      const context = checkpoint === null
        ? ""
        : await this.files.readText(checkpoint.handoffPath).catch(() => "");
      const fallbackTask = [
        "Continue the delegated task after another agent hit a usage limit.",
        "Use this checkpoint as evidence, verify it against the checkout, and report what remains.",
        context === "" ? "(No checkpoint was available.)" : context,
        "Original task:",
        task,
      ].join("\n\n");
      const result = await this.runAgent(options.fallbackAgent, options.repo, fallbackTask, options);
      fallback = {
        agent: options.fallbackAgent,
        write: options.write,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        quotaLimited: detectQuotaLimit(`${result.stdout}\n${result.stderr}`),
        checkpoint: null,
        fallback: null,
      };
      if (checkpoint !== null) {
        await this.recovery.writeResult(checkpoint.directory, {
          fallback_agent: options.fallbackAgent,
          exit_code: fallback.exitCode,
          result: fallback.stdout,
          stderr: fallback.stderr,
        });
      }
    }

    return {
      agent: options.agent,
      write: options.write,
      exitCode: first.exitCode,
      stdout: first.stdout,
      stderr: first.stderr,
      quotaLimited,
      checkpoint,
      fallback,
    };
  }

  private async assembleTask(task: string, handoffPath?: string): Promise<string> {
    if (handoffPath === undefined) return task;
    let handoff: string;
    try {
      handoff = await this.files.readText(handoffPath);
    } catch {
      throw new InputError("handoff-read", `Could not read handoff file ${handoffPath}`);
    }
    return [
      "Continue from this handoff. Verify its claims against the current checkout.",
      truncateBytes(redactText(handoff), 64 * 1024).text,
      "Task:",
      task,
    ].join("\n\n");
  }

  private async runAgent(
    agent: DelegateAgent,
    repo: string,
    task: string,
    options: DelegateOptions,
  ): Promise<ProcessResult> {
    const args = agent === "codex"
      ? ["exec", "--sandbox", options.write ? "workspace-write" : "read-only", task]
      : ["-p", "--output-format", "text", "--permission-mode", options.write ? "acceptEdits" : "plan", task];

    const result = await this.runner.run({
      command: agent,
      args,
      cwd: repo,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.onStdout === undefined ? {} : { onStdout: options.onStdout }),
      ...(options.onStderr === undefined ? {} : { onStderr: options.onStderr }),
    });
    if (result.timedOut) throw new CheckFailure("agent-timeout", `${agent} timed out`);
    return result;
  }

  private async checkpoint(
    options: DelegateOptions,
    task: string,
    result: ProcessResult,
  ): Promise<{ directory: string; handoffPath: string }> {
    let capture: HandoffCapture;
    try {
      capture = await this.capturer.capture({
        repo: options.repo,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      throw new CheckFailure(
        "recovery-capture",
        `Could not capture a recovery checkpoint: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const notes = truncateBytes(
      redactText(
        [
          `Delegated task to ${options.agent}.`,
          `Detected a usage-limit signal (exit ${result.exitCode}).`,
          task,
        ].join("\n\n"),
      ),
      8 * 1024,
    ).text;
    const markdown = renderHandoffMarkdown({
      capture,
      notes,
      summary: null,
      backend: "offline",
      model: null,
    });
    const directory = await this.recovery.createDirectory("delegate", options.agent);
    const written = await this.recovery.writeCheckpoint(directory, markdown, {
      kind: "delegate-quota",
      agent: options.agent,
      exit_code: result.exitCode,
      created_at: this.clock.now().toISOString(),
      revision: capture.revision,
    });
    return { directory: written.directory, handoffPath: written.handoffPath };
  }
}
