import { dirnamePath, joinPath } from "../../../kernel/paths.js";

import type { Clock } from "../../../kernel/clock.js";
import { InputError } from "../../../kernel/errors.js";
import { fileErrorCode, type FileStore } from "../../../kernel/files.js";
import { redactText, truncateBytes } from "../../../kernel/text.js";
import {
  HandoffCapturer,
  renderHandoffMarkdown,
  type HandoffCapture,
} from "../../handoff/api/index.js";
import type { RecoverySink, DelegateAgent, Delegator } from "../../delegation/api/index.js";

export interface ClaudeStopInput {
  session_id?: string;
  transcript_path?: string | null;
  cwd?: string;
  hook_event_name?: string;
  error?: string;
  error_details?: string;
  last_assistant_message?: string;
}

export interface ClaudeUsageInput {
  session_id?: string;
  cwd?: string;
  rate_limits?: {
    five_hour?: { used_percentage?: number; resets_at?: number };
    seven_day?: { used_percentage?: number; resets_at?: number };
    spend_limit?: { used_percentage?: number; resets_at?: number };
  };
}

export interface LifecycleCheckpoint {
  directory: string;
  handoffPath: string;
  alreadyCheckpointed: boolean;
  fallback: {
    agent: string;
    exitCode: number;
    resultPath: string;
  } | null;
  fallbackSkipped: string | null;
}

export interface LifecycleOptions {
  repo: string;
  write: boolean;
  fallbackAgent?: DelegateAgent;
  signal?: AbortSignal;
}

async function writeCheckpointWithClaim(
  files: FileStore,
  recovery: RecoverySink,
  markerPath: string,
  marker: Record<string, unknown>,
  createdAt: string,
  build: () => Promise<{ markdown: string; meta: Record<string, unknown> }>,
): Promise<{ directory: string; handoffPath: string; alreadyCheckpointed: boolean }> {
  const claimed = await files.createExclusive(
    markerPath,
    `${JSON.stringify({ ...marker, created_at: createdAt }, null, 2)}\n`,
  ).then(() => true).catch((error: unknown) => {
    if (fileErrorCode(error) === "EEXIST") {
      return false;
    }
    throw error;
  });
  if (!claimed) {
    return { directory: dirnamePath(markerPath), handoffPath: "", alreadyCheckpointed: true };
  }

  try {
    const { markdown, meta } = await build();
    const directory = await recovery.createDirectory(
      String(marker.label ?? "recovery"),
      String(marker.session ?? "unknown"),
    );
    const written = await recovery.writeCheckpoint(directory, markdown, meta);
    return { directory: written.directory, handoffPath: written.handoffPath, alreadyCheckpointed: false };
  } catch (error) {
    await files.remove(markerPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export class ClaudeLifecycle {
  constructor(
    private readonly files: FileStore,
    private readonly capturer: HandoffCapturer,
    private readonly recovery: RecoverySink,
    private readonly delegator: Delegator,
    private readonly clock: Clock,
  ) {}

  async stop(input: ClaudeStopInput, options: LifecycleOptions): Promise<LifecycleCheckpoint> {
    const session = input.session_id?.trim() || "unknown-session";
    const sessionDir = this.sessionDir(session);
    const markerPath = joinPath(sessionDir, "stop.json");
    const repo = options.repo || input.cwd;
    if (repo === undefined || repo.trim() === "") {
      throw new InputError("lifecycle-repo", "A repository path is required");
    }

    const checkpoint = await writeCheckpointWithClaim(
      this.files,
      this.recovery,
      markerPath,
      { label: "claude", session, kind: "claude-stop", error: input.error ?? null },
      this.clock.now().toISOString(),
      async () => {
        const capture = await this.capturer.capture({
          repo,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        const notes = truncateBytes(
          redactText(
            [
              `Claude Code turn failure: ${input.error ?? "unknown"}${input.error_details === undefined ? "" : ` (${input.error_details})`}`,
              input.last_assistant_message ?? "",
              "Checkpoint saved by the StopFailure lifecycle hook.",
            ].join("\n\n"),
          ),
          8 * 1024,
        ).text;
        return {
          markdown: renderHandoffMarkdown({
            capture,
            notes,
            summary: null,
            backend: "offline",
            model: null,
          }),
          meta: {
            kind: "claude-stop",
            session_id: input.session_id ?? null,
            error: input.error ?? null,
            revision: capture.revision,
            created_at: this.clock.now().toISOString(),
          },
        };
      },
    );

    if (checkpoint.alreadyCheckpointed) {
      return {
        directory: checkpoint.directory,
        handoffPath: "",
        alreadyCheckpointed: true,
        fallback: null,
        fallbackSkipped: null,
      };
    }

    if (options.fallbackAgent === undefined) {
      return { ...checkpoint, fallback: null, fallbackSkipped: null };
    }

    const recovered = await recoverLastUserPrompt(this.files, input.transcript_path ?? null);
    if (recovered === null) {
      return {
        ...checkpoint,
        fallback: null,
        fallbackSkipped: "No user request could be recovered from the transcript",
      };
    }

    const summary = await this.delegator.delegate({
      agent: options.fallbackAgent,
      repo,
      task: recovered,
      write: options.write,
      handoffPath: checkpoint.handoffPath,
      handoffOnLimit: false,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const resultPath = await this.recovery.writeResult(checkpoint.directory, {
      kind: "claude-stop-fallback",
      fallback_agent: options.fallbackAgent,
      task: recovered,
      exit_code: summary.exitCode,
      result: summary.fallback?.stdout ?? summary.stdout,
      stderr: summary.fallback?.stderr ?? summary.stderr,
      quota_limited: summary.quotaLimited,
    });
    return {
      ...checkpoint,
      fallback: {
        agent: options.fallbackAgent,
        exitCode: summary.exitCode,
        resultPath,
      },
      fallbackSkipped: null,
    };
  }

  async usage(
    input: ClaudeUsageInput,
    options: { threshold: number; repo: string; signal?: AbortSignal },
  ): Promise<{
    percentage: number | null;
    resetsAt: number | null;
    checkpoint: { directory: string; handoffPath: string } | null;
    alreadyCheckpointed: boolean;
  }> {
    const fiveHour = input.rate_limits?.five_hour;
    const percentage = typeof fiveHour?.used_percentage === "number" && Number.isFinite(fiveHour.used_percentage)
      ? fiveHour.used_percentage
      : null;
    const resetsAt = typeof fiveHour?.resets_at === "number" ? fiveHour.resets_at : null;

    if (percentage === null || percentage < options.threshold) {
      return { percentage, resetsAt, checkpoint: null, alreadyCheckpointed: false };
    }

    const session = input.session_id?.trim() || "unknown-session";
    const sessionDir = this.sessionDir(session);
    const markerPath = joinPath(sessionDir, `usage-${resetsAt ?? "no-reset"}.json`);
    const repo = options.repo || input.cwd;
    if (repo === undefined || repo.trim() === "") {
      throw new InputError("lifecycle-repo", "A repository path is required");
    }

    const result = await writeCheckpointWithClaim(
      this.files,
      this.recovery,
      markerPath,
      { label: "claude", session, kind: "claude-usage", resets_at: resetsAt },
      this.clock.now().toISOString(),
      async () => {
        const capture = await this.capturer.capture({
          repo,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        const notes = [
          `Claude Code five-hour usage reached ${percentage.toFixed(1)}%.`,
          resetsAt === null ? "" : `The window resets at ${new Date(resetsAt * 1000).toISOString()}.`,
          "Checkpoint saved by the status-line lifecycle hook.",
        ].filter((line) => line !== "").join("\n\n");
        return {
          markdown: renderHandoffMarkdown({
            capture,
            notes,
            summary: null,
            backend: "offline",
            model: null,
          }),
          meta: {
            kind: "claude-usage",
            session_id: input.session_id ?? null,
            used_percentage: percentage,
            resets_at: resetsAt,
            revision: capture.revision,
            created_at: this.clock.now().toISOString(),
          },
        };
      },
    );

    return {
      percentage,
      resetsAt,
      checkpoint: result.alreadyCheckpointed ? null : { directory: result.directory, handoffPath: result.handoffPath },
      alreadyCheckpointed: result.alreadyCheckpointed,
    };
  }

  private sessionDir(session: string): string {
    return this.recovery.sessionDirectory("claude", session);
  }
}

export async function recoverLastUserPrompt(
  files: FileStore,
  transcriptPath: string | null,
): Promise<string | null> {
  if (transcriptPath === null || transcriptPath.trim() === "") return null;
  let raw: string;
  try {
    raw = await files.readText(transcriptPath);
  } catch {
    return null;
  }

  const lines = raw.split("\n").filter((line) => line.trim() !== "");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line === undefined) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line) as unknown;
    } catch {
      continue;
    }
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as { type?: unknown; message?: { role?: unknown; content?: unknown } };
    if (record.type !== "user" || record.message?.role !== "user") continue;
    const content = record.message.content;
    let text = "";
    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      text = content
        .filter((part): part is { type: "text"; text: string } =>
          typeof part === "object" && part !== null &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string")
        .map((part) => part.text)
        .join("\n");
    }
    const trimmed = text.trim();
    if (
      trimmed === "" ||
      trimmed.startsWith("<command-name>") ||
      trimmed.startsWith("<local-command")
    ) {
      continue;
    }
    return truncateBytes(trimmed, 8 * 1024).text;
  }
  return null;
}

export function formatUsageLine(
  percentage: number | null,
  resetsAt: number | null,
  checkpointed: boolean,
): string {
  if (percentage === null) return "wa: usage unavailable";
  const reset = resetsAt === null ? "" : ` | resets ${new Date(resetsAt * 1000).toISOString().slice(11, 16)} UTC`;
  return `wa: 5h ${percentage.toFixed(0)}%${reset}${checkpointed ? " | checkpoint saved" : ""}`;
}

export type { HandoffCapture };
