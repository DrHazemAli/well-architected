import { resolve } from "node:path";

import { InputError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { redactText, truncateBytes } from "../core/text.js";
import {
  HandoffCapturer,
  HANDOFF_SUMMARY_SYSTEM,
  buildSummaryPrompt,
  renderHandoffMarkdown,
  type HandoffCapture,
} from "../domain/handoff/index.js";
import type { MemoryService } from "../domain/memory/service.js";
import type { ModelProviderRegistry } from "../domain/model.js";
import { NO_MOTION_ENV, Progress } from "../core/progress.js";
import { readTextArtifact } from "./support.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG, providerOverrides } from "./types.js";

export class HandoffCommand implements Command {
  readonly path = ["handoff"] as const;
  readonly summary = "Capture Git state into a handoff report, optionally with a model-written summary.";
  readonly usage = "wa handoff [--note TEXT] [--note-file FILE] [-o FILE] [--backend NAME] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "note", type: "list", description: "Operator note; repeatable", valueName: "text" },
    { name: "note-file", type: "list", description: "Read notes from a file, or - for stdin", valueName: "file" },
    { name: "output", short: "o", type: "string", description: "Write the Markdown report here", valueName: "file" },
    { name: "repo", type: "string", description: "Git checkout to capture", valueName: "path" },
    { name: "base", type: "string", description: "Baseline revision", valueName: "ref" },
    { name: "backend", type: "string", description: "offline, codex, claude, or a model provider", valueName: "name" },
    { name: "model", type: "string", description: "Model or deployment name", valueName: "id" },
    { name: "api-base", type: "string", description: "Override the provider endpoint", valueName: "url" },
    { name: "key-env", type: "string", description: "Environment variable that holds the API key", valueName: "name" },
    { name: "force", type: "boolean", description: "Replace an existing output file" },
  ];

  constructor(
    private readonly capturer: HandoffCapturer,
    private readonly providers: ModelProviderRegistry,
    private readonly memory: MemoryService,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const repoArg = options.string("repo");
    const repo = resolve(execution.cwd, repoArg ?? ".");
    const outputArg = options.string("output");
    const outputPath = outputArg === undefined ? undefined : resolve(execution.cwd, outputArg);

    if (outputPath !== undefined && !options.boolean("force") && await execution.files.exists(outputPath)) {
      throw new InputError(
        "output-exists",
        `Refusing to replace ${outputPath}`,
        "Pass --force to replace it.",
      );
    }

    const notes = await this.collectNotes(options, execution);
    const base = options.string("base");
    const capture = await this.capturer.capture({
      repo,
      ...(base === undefined ? {} : { base }),
      signal: execution.signal,
    });

    const requestedBackend = options.string("backend") ?? execution.env.get("WA_HANDOFF_BACKEND") ?? "offline";
    const modelSetting = options.string("model") ?? execution.env.get("WA_HANDOFF_MODEL") ?? execution.env.get("WA_MODEL");
    let backend = requestedBackend;
    let model: string | null = null;
    let summary: string | null = null;
    let summaryError: string | undefined;

    if (requestedBackend !== "offline") {
      const progress = new Progress(execution.output, `Summarising with ${requestedBackend}`, { noMotion: execution.env.get(NO_MOTION_ENV) === "1" });
      progress.start();
      try {
        const baseOverrides = providerOverrides(options) ?? {};
        const selection = await execution.modelConfig.resolve(
          {
            ...baseOverrides,
            provider: requestedBackend,
            ...(modelSetting === undefined ? {} : { model: modelSetting }),
          },
          execution.env,
          repo,
        );
        if (selection === undefined) throw new InputError("provider", "No model provider selected");
        const provider = this.providers.create(selection);
        model = provider.model;
        const response = await provider.complete(
          {
            system: HANDOFF_SUMMARY_SYSTEM,
            prompt: buildSummaryPrompt({ capture, notes, backend: requestedBackend, model }),
            maxTokens: 1200,
            temperature: 0,
          },
          execution.signal,
        );
        summary = truncateBytes(redactText(response.text), 16 * 1024).text;
      } catch (error) {
        backend = "offline";
        summaryError = redactText(error instanceof Error ? error.message : String(error));
      } finally {
        progress.stop();
      }
    }

    const markdown = renderHandoffMarkdown({
      capture,
      notes,
      summary,
      backend,
      model: summary === null ? null : model,
      ...(summaryError === undefined ? {} : { error: summaryError }),
    });

    if (outputPath !== undefined) {
      await execution.files.writeTextAtomic(outputPath, markdown);
    }

    let memoryId: string | null = null;
    try {
      const record = await this.memory.recordHandoff(
        repo,
        {
          notes,
          summary,
          revision: capture.revision,
          ...(outputPath === undefined ? {} : { outputPath }),
        },
        execution.signal,
      );
      memoryId = record?.id ?? null;
    } catch (error) {
      execution.output.diagnostic(
        `Memory was not updated: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const failed = summaryError !== undefined;
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        backend,
        requested_backend: requestedBackend,
        model: summary === null ? null : model,
        summary_error: summaryError ?? null,
        memory_id: memoryId,
        output_path: outputPath ?? null,
        markdown,
        report: summarizeCapture(capture),
      });
    } else {
      if (outputPath !== undefined) {
        execution.output.writeLine(`Wrote ${outputPath}`);
      } else {
        execution.output.write(markdown);
      }
      if (memoryId !== null) execution.output.diagnostic(`Memory record ${memoryId}`);
      if (summaryError !== undefined) {
        execution.output.diagnostic(`Model summary failed; wrote the offline report: ${summaryError}`);
      }
    }
    return failed ? 1 : 0;
  }

  private async collectNotes(
    options: ReturnType<typeof parseOptions>,
    execution: CommandExecution,
  ): Promise<string> {
    const parts: string[] = [...options.list("note")];
    for (const file of options.list("note-file")) {
      if (file === "-") {
        parts.push(await execution.input.readAll(execution.signal));
        continue;
      }
      parts.push(
        await readTextArtifact(execution.files, execution.input, file, execution.cwd, execution.signal),
      );
    }
    const notes = truncateBytes(redactText(parts.filter((part) => part.trim() !== "").join("\n\n")), 16 * 1024).text;
    return notes;
  }
}

function summarizeCapture(capture: HandoffCapture): Record<string, unknown> {
  return {
    generated_at: capture.generatedAt,
    repository: capture.repoRoot,
    revision: capture.revision,
    base: capture.base,
    commits: capture.commits.map((commit) => ({
      sha: commit.sha,
      short_sha: commit.shortSha,
      subject: commit.subject,
      author: commit.author,
      date: commit.date,
    })),
    status: capture.status,
    untracked: capture.untracked,
    staged_bytes: capture.staged.bytes,
    staged_truncated: capture.staged.truncated,
    unstaged_bytes: capture.unstaged.bytes,
    unstaged_truncated: capture.unstaged.truncated,
  };
}
