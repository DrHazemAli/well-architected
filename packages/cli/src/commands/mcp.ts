import { resolve } from "node:path";

import { UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import type { MemoryService } from "../domain/memory/service.js";
import type { ModelProvider } from "../domain/model.js";
import type { ModelProviderFactory } from "../infrastructure/providers/ModelProviderFactory.js";
import { McpServer } from "../mcp/McpServer.js";
import type { Command, CommandExecution } from "./types.js";
import { PROVIDER_FLAGS, providerSelection } from "./types.js";

export class McpCommand implements Command {
  readonly path = ["mcp"] as const;
  readonly summary = "Run a read-only stdio MCP server for one checkout's project memory.";
  readonly usage = "wa mcp --repo /absolute/project/path [--semantic] [provider options]";
  readonly flags: readonly FlagSpec[] = [
    { name: "repo", type: "string", description: "Project checkout to scope the server to", valueName: "path" },
    { name: "semantic", type: "boolean", description: "Enable model reranking for memory_search" },
    ...PROVIDER_FLAGS,
  ];

  constructor(
    private readonly memory: MemoryService,
    private readonly providers: ModelProviderFactory,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const repo = resolve(execution.cwd, options.string("repo") ?? ".");
    const stat = await execution.files.stat(repo).catch(() => null);
    if (stat === null || !stat.isDirectory) {
      throw new UsageError("--repo must name a readable project directory");
    }

    let semanticProvider: ModelProvider | undefined;
    if (options.boolean("semantic")) {
      const selection = providerSelection(options, execution.env);
      if (selection === undefined) {
        throw new UsageError("--semantic requires --provider or WA_MODEL_PROVIDER");
      }
      semanticProvider = this.providers.create(selection);
    }

    const server = new McpServer({
      repo,
      memory: this.memory,
      version: execution.version,
      ...(semanticProvider === undefined ? {} : { semanticProvider }),
    });
    await server.run();
    return 0;
  }
}
