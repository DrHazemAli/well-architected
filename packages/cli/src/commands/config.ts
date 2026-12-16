import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import type { ConfigScope } from "../domain/config/index.js";
import { isConfigObject } from "../domain/config/index.js";
import type { ConfigService } from "../domain/config/ConfigService.js";
import type { ModelConfigService } from "../domain/config/ModelConfigService.js";
import {
  applyModelSettingsRaw,
  applyPricingRateRaw,
  removePricingRateRaw,
  type ModelSettings,
  type PricingRates,
  type PricingTable,
} from "../domain/modelConfig.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

const EFFECTIVE_SCOPE: FlagSpec = {
  name: "scope",
  type: "string",
  description: "Configuration scope: user, project, or effective",
  valueName: "scope",
  choices: ["user", "project", "effective"],
  default: "effective",
};

const WRITE_SCOPE: FlagSpec = {
  name: "scope",
  type: "string",
  description: "Configuration scope to write: user or project",
  valueName: "scope",
  choices: ["user", "project"],
  default: "user",
};

function scopeOf(options: ReturnType<typeof parseOptions>, allowEffective: boolean): ConfigScope | "effective" {
  const value = options.string("scope") ?? (allowEffective ? "effective" : "user");
  if (value === "effective" && !allowEffective) {
    throw new UsageError("--scope must be user or project");
  }
  return value as ConfigScope | "effective";
}

function formatYaml(value: unknown): string {
  return stringifyYaml(value, { lineWidth: 100 }).trimEnd();
}

function parseValue(raw: string): unknown {
  try {
    return parseYaml(raw) as unknown;
  } catch (error) {
    throw new InputError("config-value", `Could not parse configuration value: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function setPath(target: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split(".").map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === "")) {
    throw new UsageError("Configuration keys must be non-empty dotted paths");
  }
  if (parts.some((part) => part === "__proto__" || part === "constructor" || part === "prototype")) {
    throw new UsageError("Configuration keys cannot use prototype property names");
  }
  let cursor = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]!;
    const next = cursor[part];
    if (next === undefined) {
      cursor[part] = {};
    } else if (!isConfigObject(next)) {
      throw new InputError("config-path", `Cannot set ${key}: ${parts.slice(0, index + 1).join(".")} is not a mapping`);
    }
    cursor = cursor[part] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]!] = value;
}

function modelFlags(options: ReturnType<typeof parseOptions>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const provider = options.string("provider");
  const model = options.string("model");
  const apiBase = options.string("api-base");
  const keyEnv = options.string("key-env");
  const apiVersion = options.string("api-version");
  if (provider !== undefined) patch.provider = provider;
  if (model !== undefined) patch.model = model;
  if (apiBase !== undefined) patch.apiBase = apiBase;
  if (keyEnv !== undefined) patch.credentialEnv = keyEnv;
  if (apiVersion !== undefined) patch.apiVersion = apiVersion;
  return patch;
}

export class ConfigShowCommand implements Command {
  readonly path = ["config", "show"] as const;
  readonly summary = "Show validated user, project, or effective configuration.";
  readonly usage = "wa config show [--scope effective|user|project] [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG, EFFECTIVE_SCOPE];

  constructor(private readonly config: ConfigService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const scope = scopeOf(options, true);
    const config = scope === "effective"
      ? (await this.config.load(execution.cwd)).effective
      : (await this.config.loadLayer(scope, execution.cwd)).raw;
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, scope, config });
    } else {
      execution.output.writeLine(formatYaml(config));
    }
    return 0;
  }
}

export class ConfigSetCommand implements Command {
  readonly path = ["config", "set"] as const;
  readonly summary = "Set one validated value in user or project configuration.";
  readonly usage = "wa config set <section.path> <value> [--scope user|project] [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG, WRITE_SCOPE];

  constructor(private readonly config: ConfigService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 2, maxPositionals: 2 });
    const key = options.requirePositional(0, "<section.path>");
    const value = parseValue(options.requirePositional(1, "<value>"));
    const scope = scopeOf(options, false) as ConfigScope;
    const updated = await this.config.update(scope, execution.cwd, (raw) => {
      setPath(raw, key, value);
    });
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, scope, key, config: updated });
    } else {
      execution.output.writeLine(`Set ${key} in ${scope} configuration`);
    }
    return 0;
  }
}

export class ConfigValidateCommand implements Command {
  readonly path = ["config", "validate"] as const;
  readonly summary = "Validate configuration files, schema sections, and secret rejection.";
  readonly usage = "wa config validate [--scope effective|user|project] [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG, EFFECTIVE_SCOPE];

  constructor(private readonly config: ConfigService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const scope = scopeOf(options, true);
    const report = await this.config.validate(execution.cwd, scope);
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, scope, valid: report.valid, issues: report.issues });
    } else {
      execution.output.writeLine(report.valid ? "Configuration is valid." : "Configuration is invalid.");
      for (const issue of report.issues) {
        execution.output.writeLine(`  ${issue.path}: ${issue.message}`);
      }
    }
    return report.valid ? 0 : 1;
  }
}

export class ConfigAgentCommand implements Command {
  readonly path = ["config", "agent"] as const;
  readonly summary = "Show or update the foundation model/agent provider configuration.";
  readonly usage = "wa config agent [--provider NAME] [--model ID] [--api-base URL] [--key-env NAME] [--api-version V] [--scope user|project|effective] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    EFFECTIVE_SCOPE,
    { name: "provider", type: "string", description: "Model or coding-agent provider", valueName: "name" },
    { name: "model", type: "string", description: "Default model or deployment", valueName: "id" },
    { name: "api-base", type: "string", description: "Provider endpoint override", valueName: "url" },
    { name: "key-env", type: "string", description: "Environment variable holding the API key", valueName: "name" },
    { name: "api-version", type: "string", description: "Azure OpenAI API version", valueName: "version" },
  ];

  constructor(
    private readonly config: ConfigService,
    private readonly modelConfig: ModelConfigService,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const patch = modelFlags(options);
    const requestedScope = scopeOf(options, true);
    if (Object.keys(patch).length > 0) {
      const scope = requestedScope === "effective" ? "user" : requestedScope;
      if (options.has("scope") && requestedScope === "effective") throw new UsageError("--scope must be user or project when updating");
      const updated = await this.config.update(scope, execution.cwd, (raw) => {
        raw.models = applyModelSettingsRaw(raw.models, patch as Partial<ModelSettings>);
      });
      if (options.boolean("json")) {
        execution.output.json({ schema_version: 1, scope, models: updated.models ?? {}, config: updated });
      } else {
        execution.output.writeLine(formatYaml(updated.models ?? {}));
      }
      return 0;
    }
    const models = requestedScope === "effective"
      ? ((await this.modelConfig.settings(execution.cwd)) ?? {})
      : (((await this.config.loadLayer(requestedScope, execution.cwd)).sections.models as ModelSettings | undefined) ?? {});
    const selection = await this.modelConfig.resolve(undefined, execution.env, execution.cwd);
    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        scope: requestedScope,
        models,
        selection: selection ?? null,
      });
    } else {
      execution.output.writeLine(formatYaml(models));
      if (selection !== undefined) {
        execution.output.writeLine(`Resolved provider: ${selection.provider}${selection.model === undefined ? "" : ` (${selection.model})`}`);
      }
    }
    return 0;
  }
}

export class ConfigPricingCommand implements Command {
  readonly path = ["config", "pricing"] as const;
  readonly summary = "Show configured model pricing rates in USD per million tokens.";
  readonly usage = "wa config pricing [--scope effective|user|project] [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG, EFFECTIVE_SCOPE];

  constructor(
    private readonly config: ConfigService,
    private readonly modelConfig: ModelConfigService,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const scope = scopeOf(options, true);
    let pricing: PricingTable;
    if (scope === "effective") {
      pricing = await this.modelConfig.pricing(execution.cwd);
    } else {
      pricing = ((await this.config.loadLayer(scope, execution.cwd)).sections.pricing as PricingTable | undefined) ?? {};
    }
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, scope, pricing });
    } else if (Object.keys(pricing).length === 0) {
      execution.output.writeLine("No pricing configured.");
    } else {
      execution.output.writeLine(formatYaml(pricing));
    }
    return 0;
  }
}

export class ConfigPricingSetCommand implements Command {
  readonly path = ["config", "pricing", "set"] as const;
  readonly summary = "Set model pricing rates in USD per million tokens.";
  readonly usage = "wa config pricing set <model> --input RATE --output RATE [--cache-read RATE] [--cache-write RATE] [--provider NAME] [--scope user|project] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    WRITE_SCOPE,
    { name: "provider", type: "string", description: "Provider id; defaults to the configured model provider", valueName: "name" },
    { name: "input", type: "number", description: "USD per million input tokens", valueName: "rate" },
    { name: "output", type: "number", description: "USD per million output tokens", valueName: "rate" },
    { name: "cache-read", type: "number", description: "USD per million cache-read tokens", valueName: "rate" },
    { name: "cache-write", type: "number", description: "USD per million cache-write tokens", valueName: "rate" },
  ];

  constructor(private readonly config: ConfigService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const model = options.requirePositional(0, "<model>").trim();
    const input = options.number("input");
    const output = options.number("output");
    if (input === undefined) throw new UsageError("Missing required option --input");
    if (output === undefined) throw new UsageError("Missing required option --output");
    const provider = await resolvePricingProvider(options.string("provider"), this.config, execution);
    const scope = scopeOf(options, false) as ConfigScope;
    const rates: PricingRates = {
      input,
      output,
      ...(options.number("cache-read") === undefined ? {} : { cache_read: options.number("cache-read")! }),
      ...(options.number("cache-write") === undefined ? {} : { cache_write: options.number("cache-write")! }),
    };
    const updated = await this.config.update(scope, execution.cwd, (raw) => {
      raw.pricing = applyPricingRateRaw(raw.pricing, provider, model, rates);
    });
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, scope, provider, model, rates, config: updated });
    } else {
      execution.output.writeLine(`Set pricing for ${provider}/${model} in ${scope} configuration`);
    }
    return 0;
  }
}

export class ConfigPricingRemoveCommand implements Command {
  readonly path = ["config", "pricing", "remove"] as const;
  readonly summary = "Remove one model from configured pricing.";
  readonly usage = "wa config pricing remove <model> [--provider NAME] [--scope user|project] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    WRITE_SCOPE,
    { name: "provider", type: "string", description: "Provider id; defaults to the configured model provider", valueName: "name" },
  ];

  constructor(private readonly config: ConfigService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const model = options.requirePositional(0, "<model>").trim();
    const provider = await resolvePricingProvider(options.string("provider"), this.config, execution);
    const scope = scopeOf(options, false) as ConfigScope;
    const updated = await this.config.update(scope, execution.cwd, (raw) => {
      try {
        raw.pricing = removePricingRateRaw(raw.pricing, provider, model);
      } catch (error) {
        if (error instanceof InputError && error.code === "pricing-missing") {
          throw new InputError("pricing-missing", `No pricing for ${provider}/${model} in ${scope} configuration`);
        }
        throw error;
      }
    });
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, scope, provider, model, removed: true, config: updated });
    } else {
      execution.output.writeLine(`Removed pricing for ${provider}/${model} from ${scope} configuration`);
    }
    return 0;
  }
}

async function resolvePricingProvider(
  explicit: string | undefined,
  config: ConfigService,
  execution: CommandExecution,
): Promise<string> {
  if (explicit !== undefined && explicit.trim() !== "") return explicit.trim();
  const envProvider = execution.env.get("WA_MODEL_PROVIDER")?.trim();
  if (envProvider !== undefined && envProvider !== "") return envProvider;
  const models = (await config.load(execution.cwd)).sections.models as ModelSettings | undefined;
  if (models?.provider !== undefined) return models.provider;
  throw new UsageError("Provide --provider or configure models.provider first");
}
