import { parseOptions, type FlagSpec } from "../core/options.js";
import type { ModelProviderFactory } from "../infrastructure/providers/ModelProviderFactory.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

export class BackendsCommand implements Command {
  readonly path = ["backends"] as const;
  readonly summary = "Show model and coding-agent backends and whether their credentials are present.";
  readonly usage = "wa backends [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  constructor(private readonly providers: ModelProviderFactory) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const backends = this.providers.catalog();

    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, backends });
      return 0;
    }

    execution.output.writeLine("Backend              Available  Detail");
    for (const backend of backends) {
      execution.output.writeLine(
        `${backend.id.padEnd(20)} ${backend.available ? "yes" : "no "}        ${backend.detail}`,
      );
    }
    return 0;
  }
}
