import { resolve } from "node:path";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { redactText } from "../core/text.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import type { ModelProviderFactory } from "../infrastructure/providers/ModelProviderFactory.js";
import type { MemorySearchHit } from "../domain/memory/types.js";
import { MEMORY_KINDS, isMemoryKind } from "../domain/memory/types.js";
import {
  formatMemoryContext,
  type MemoryService,
} from "../domain/memory/service.js";
import { rerankMemory } from "../domain/memory/semantic.js";
import { isRecord } from "./support.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG, PROVIDER_FLAGS, providerSelection } from "./types.js";

export class MemoryInitCommand implements Command {
  readonly path = ["memory", "init"] as const;
  readonly summary = "Enable project memory for this Git checkout.";
  readonly usage = "wa memory init [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly memory: MemoryService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const paths = await this.memory.init(execution.cwd, execution.signal);
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        initialized: true,
        repository: paths.root,
        data_directory: paths.dataDir,
      });
    } else {
      execution.output.writeLine(`Project memory initialized for ${paths.root}`);
      execution.output.writeLine(paths.dataDir);
    }
    return 0;
  }
}

export class MemoryAddCommand implements Command {
  readonly path = ["memory", "add"] as const;
  readonly summary = "Record a decision, evidence, verification note, or context.";
  readonly usage = "wa memory add <title> --body TEXT|FILE [--kind KIND] [--source REF] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "kind", type: "string", description: "decision, evidence, verification, note, context, or source", valueName: "kind", choices: MEMORY_KINDS, default: "note" },
    { name: "body", type: "string", description: "Body text, or a file to read", valueName: "text", },
    { name: "source", type: "string", description: "Source path or reference", valueName: "ref" },
  ];

  constructor(
    private readonly memory: MemoryService,
    private readonly git: GitRepository,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1 });
    const title = options.positionals.join(" ").trim();
    const bodyArgument = options.requiredString("body", "body");
    const bodyPath = resolve(execution.cwd, bodyArgument);
    const body = (await execution.files.isFile(bodyPath))
      ? await execution.files.readText(bodyPath)
      : bodyArgument;
    const kind = options.string("kind") ?? "note";
    if (!isMemoryKind(kind)) throw new UsageError("Invalid memory kind");

    let revision: string | undefined;
    try {
      const root = await this.git.root(execution.cwd, execution.signal);
      revision = await this.git.currentRevision(root, execution.signal);
    } catch {
      revision = undefined;
    }
    const source = options.string("source");
    const record = await this.memory.add(
      execution.cwd,
      {
        kind,
        title,
        body,
        ...(source === undefined ? {} : { source }),
        ...(revision === undefined ? {} : { revision }),
      },
      execution.signal,
    );

    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, record });
    } else {
      execution.output.writeLine(`Stored ${record.kind} ${record.id}`);
      execution.output.writeLine(record.title);
    }
    return 0;
  }
}

export class MemorySearchCommand implements Command {
  readonly path = ["memory", "search"] as const;
  readonly summary = "Search project memory lexically, optionally reranking with a model.";
  readonly usage = "wa memory search <query> [--semantic] [--kind KIND] [--limit N] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "semantic", type: "boolean", description: "Rerank a bounded candidate set with the selected model" },
    { name: "kind", type: "string", description: "Restrict to a memory kind", valueName: "kind", choices: MEMORY_KINDS },
    { name: "limit", type: "number", description: "Maximum results (1-50)", valueName: "N", default: 10 },
    ...PROVIDER_FLAGS,
  ];

  constructor(
    private readonly memory: MemoryService,
    private readonly providers: ModelProviderFactory,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1 });
    const query = options.positionals.join(" ").trim();
    if (query === "") throw new UsageError("Provide a search query");
    const limit = clampLimit(options.number("limit") ?? 10);
    const kindValue = options.string("kind");
    if (kindValue !== undefined && !isMemoryKind(kindValue)) throw new UsageError("Invalid memory kind");
    const kind = kindValue;

    const lexicalLimit = options.boolean("semantic") ? 30 : limit;
    let hits = await this.memory.search(execution.cwd, query, lexicalLimit, kind, execution.signal);
    let semantic = false;
    let fallbackReason: string | null = null;
    let candidateCount = hits.length;

    if (options.boolean("semantic") && hits.length > 0) {
      const selection = providerSelection(options, execution.env);
      if (selection === undefined) {
        fallbackReason = "No model provider selected; used lexical search";
      } else {
        try {
          const provider = this.providers.create(selection);
          const ranked = await rerankMemory(query, hits, provider, limit, execution.signal);
          hits = ranked.hits;
          candidateCount = ranked.candidateCount;
          semantic = true;
        } catch (error) {
          fallbackReason = redactText(error instanceof Error ? error.message : String(error));
        }
      }
    }

    hits = hits.slice(0, limit);
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        query,
        semantic,
        candidate_count: candidateCount,
        fallback_reason: fallbackReason,
        count: hits.length,
        hits: hits.map(hitJson),
      });
    } else {
      if (hits.length === 0) {
        execution.output.writeLine("No matching memory records.");
      } else {
        execution.output.writeLine(`${hits.length} result${hits.length === 1 ? "" : "s"}${semantic ? " (semantic)" : ""}`);
        for (const hit of hits) {
          execution.output.writeLine(`${hit.record.id} [${hit.record.kind}] ${hit.record.title}`);
          execution.output.writeLine(`  ${hit.excerpt}`);
        }
      }
      if (fallbackReason !== null) execution.output.diagnostic(fallbackReason);
    }
    return 0;
  }
}

export class MemoryGetCommand implements Command {
  readonly path = ["memory", "get"] as const;
  readonly summary = "Show one memory record.";
  readonly usage = "wa memory get <id> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly memory: MemoryService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const id = options.requirePositional(0, "<id>");
    const record = await this.memory.get(execution.cwd, id, execution.signal);
    if (record === null) throw new InputError("memory-not-found", `No memory record ${id}`);
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, record });
    } else {
      execution.output.writeLine(`${record.id} [${record.kind}] ${record.title}`);
      execution.output.writeLine(`Revision: ${record.revision ?? "none"}`);
      execution.output.writeLine(`Source: ${record.source ?? "none"}`);
      execution.output.writeLine("");
      execution.output.write(record.body.endsWith("\n") ? record.body : `${record.body}\n`);
    }
    return 0;
  }
}

export class MemoryForgetCommand implements Command {
  readonly path = ["memory", "forget"] as const;
  readonly summary = "Delete one memory record.";
  readonly usage = "wa memory forget <id> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly memory: MemoryService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const id = options.requirePositional(0, "<id>");
    const removed = await this.memory.forget(execution.cwd, id, execution.signal);
    if (!removed) throw new InputError("memory-not-found", `No memory record ${id}`);
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, forgotten: id });
    } else {
      execution.output.writeLine(`Forgot ${id}`);
    }
    return 0;
  }
}

export class MemoryPromptHookCommand implements Command {
  readonly path = ["memory", "prompt-hook"] as const;
  readonly summary = "UserPromptSubmit hook: add relevant project memory as context.";
  readonly usage = "wa memory prompt-hook --repo /absolute/project/path [--semantic]";
  readonly flags: readonly FlagSpec[] = [
    { name: "repo", type: "string", description: "Project checkout", valueName: "path" },
    { name: "semantic", type: "boolean", description: "Rerank with the selected model" },
    { name: "limit", type: "number", description: "Maximum records", valueName: "N", default: 5 },
    ...PROVIDER_FLAGS,
  ];

  constructor(
    private readonly memory: MemoryService,
    private readonly providers: ModelProviderFactory,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    try {
      const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
      const repo = resolve(execution.cwd, options.string("repo") ?? ".");
      const raw = await execution.input.readAll(execution.signal);
      let payload: unknown;
      try {
        payload = JSON.parse(raw) as unknown;
      } catch {
        throw new InputError("hook-input", "The hook input is not valid JSON");
      }
      if (!isRecord(payload) || typeof payload.prompt !== "string" || payload.prompt.trim() === "") {
        throw new InputError("hook-input", "The hook input needs a prompt string");
      }
      const limit = clampLimit(options.number("limit") ?? 5, 5);
      let hits: MemorySearchHit[];
      try {
        hits = await this.memory.search(repo, payload.prompt, options.boolean("semantic") ? 30 : limit, undefined, execution.signal);
      } catch (error) {
        if (error instanceof InputError && error.code === "memory-not-initialized") return 0;
        throw error;
      }

      if (options.boolean("semantic") && hits.length > 0) {
        const selection = providerSelection(options, execution.env);
        if (selection !== undefined) {
          try {
            const provider = this.providers.create(selection);
            hits = (await rerankMemory(payload.prompt, hits, provider, limit, execution.signal)).hits;
          } catch {
            // Keep lexical recall; a prompt hook must not block the prompt.
          }
        }
      }

      const context = formatMemoryContext(hits.slice(0, limit));
      if (context !== "") {
        execution.output.json({
          hookSpecificOutput: {
            hookEventName: "UserPromptSubmit",
            additionalContext: context,
          },
        });
      }
      return 0;
    } catch (error) {
      execution.output.diagnostic(
        `wa memory prompt-hook: ${error instanceof Error ? redactText(error.message) : "failed"}`,
      );
      return 0;
    }
  }
}

function hitJson(hit: MemorySearchHit): Record<string, unknown> {
  return {
    id: hit.record.id,
    kind: hit.record.kind,
    title: hit.record.title,
    body: hit.record.body,
    source: hit.record.source,
    revision: hit.record.revision,
    created_at: hit.record.createdAt,
    score: hit.score,
    excerpt: hit.excerpt,
  };
}

function clampLimit(value: number, maximum = 50): number {
  return Math.min(maximum, Math.max(1, Math.floor(value)));
}
