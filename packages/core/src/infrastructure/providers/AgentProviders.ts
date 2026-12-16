import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import type { Environment } from "../../platform/environment.js";
import { CheckFailure, InputError } from "../../kernel/errors.js";
import { redactText, truncateBytes } from "../../kernel/text.js";
import type {
  DelegatedAgentRequest,
  CapabilityResult,
  DelegatedAgentModel,
  DelegatedAgentResult,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelUsage,
} from "../../platform/model.js";
import type { ProcessRunner } from "../../platform/process.js";
import { CLAUDE_BUILTIN_TOOL_DENYLIST, claudePrintCommand, codexExecCommand } from "./AgentCliCommands.js";

abstract class CliProvider implements ModelProvider {
  abstract readonly id: string;
  abstract readonly model: string;

  constructor(protected readonly runner: ProcessRunner) {}

  abstract complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse>;

  protected async run(
    command: string,
    args: string[],
    input: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<ModelResponse> {
    const result = await this.runner.run({
      command,
      args,
      ...(input === undefined ? {} : { input }),
      ...(signal === undefined ? {} : { signal }),
    });
    if (result.exitCode !== 0) {
      const detail = truncateBytes(redactText(result.stderr.trim()), 500).text;
      throw new CheckFailure(
        "model-request",
        `${command} failed with exit code ${result.exitCode}${detail === "" ? "" : `: ${detail}`}`,
      );
    }
    const text = result.stdout.trim();
    if (text === "") throw new CheckFailure("model-empty", `${command} returned an empty completion`);
    return { text, model: this.model, provider: this.id };
  }
}

export class CodexProvider extends CliProvider implements DelegatedAgentModel {
  readonly id = "codex";

  constructor(
    runner: ProcessRunner,
    readonly model = "codex-default",
    private readonly env?: Environment,
  ) {
    super(runner);
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const prompt = request.system === undefined
      ? request.prompt
      : `${request.system}\n\n${request.prompt}`;
    const command = codexExecCommand(this.model, "read-only", prompt);
    return this.run(command.command, command.args, undefined, signal);
  }

  async runAgent(request: DelegatedAgentRequest, signal?: AbortSignal): Promise<DelegatedAgentResult> {
    if (request.toolHost === undefined) {
      throw new CheckFailure("capability-unsupported", "Codex delegated execution needs a bound tool host");
    }
    const host = request.toolHost;
    const settings = [
      ["mcp_servers", host.name, "command"].join(".") + "=" + JSON.stringify(host.command.command),
      ["mcp_servers", host.name, "args"].join(".") + "=" + JSON.stringify(host.command.args),
      ["mcp_servers", host.name, "default_tools_approval_mode"].join(".") + '="approve"',
      ["mcp_servers", host.name, "enabled_tools"].join(".") + "=" + JSON.stringify(host.tools.map((tool) => tool.name)),
    ];
    for (const [key, value] of Object.entries(host.command.env ?? {})) {
      settings.push(`mcp_servers.${host.name}.env.${key}=${JSON.stringify(value)}`);
    }
    const prompt = request.systemPrompt === undefined
      ? request.prompt
      : `${request.systemPrompt}\n\n${request.prompt}`;
    const directory = await mkdtemp(join(tmpdir(), "wa-codex-"));
    try {
      const codexHome = join(directory, "codex-home");
      await mkdir(codexHome, { recursive: true });
      const userCodexHome = this.env?.get("CODEX_HOME")?.trim() || join(this.env?.home() ?? homedir(), ".codex");
      const authTarget = join(codexHome, "auth.json");
      await copyFile(join(userCodexHome, "auth.json"), authTarget).then(
        () => chmod(authTarget, 0o600),
        () => undefined,
      );
      const workspace = request.cwd ?? directory;
      const args = [
        "exec",
        "--ignore-user-config",
        "--strict-config",
        "--sandbox", "read-only",
        "--ephemeral",
        "--skip-git-repo-check",
        "--json",
      ];
      args.push("-C", workspace);
      if (this.model !== "codex-default") args.push("--model", this.model);
      for (const setting of settings) args.push("-c", setting);
      args.push(prompt);
      const result = await this.runner.run({
        command: "codex",
        args,
        cwd: workspace,
        envOverrides: { CODEX_HOME: codexHome },
        isolateProcessGroup: true,
        ...(signal === undefined ? {} : { signal }),
      });
      if (result.exitCode !== 0) {
        let detail = truncateBytes(redactText(result.stderr.trim()), 500).text;
        try {
          const parsed = parseCodexJsonl(result.stdout);
          if (parsed.text.trim() !== "") detail = truncateBytes(redactText(parsed.text), 500).text;
        } catch (error) {
          if (error instanceof Error && error.message.trim() !== "") detail = truncateBytes(redactText(error.message), 500).text;
        }
        throw new CheckFailure("agent-request", `codex failed with exit code ${result.exitCode}${detail === "" ? "" : `: ${detail}`}`);
      }
      const parsed = parseCodexJsonl(result.stdout);
      return { text: parsed.text, model: this.model, provider: this.id, ...(parsed.usage === undefined ? {} : { usage: parsed.usage }) };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

export class ClaudeProvider extends CliProvider implements DelegatedAgentModel {
  readonly id = "claude";

  constructor(
    runner: ProcessRunner,
    readonly model = "claude-default",
  ) {
    super(runner);
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const prompt = request.system === undefined
      ? request.prompt
      : `${request.system}\n\n${request.prompt}`;
    const command = claudePrintCommand(this.model, "plan", prompt, true);
    return this.run(command.command, command.args, undefined, signal);
  }

  async runAgent(request: DelegatedAgentRequest, signal?: AbortSignal): Promise<DelegatedAgentResult> {
    const host = request.toolHost;
    if (host === undefined) {
      throw new CheckFailure("capability-unsupported", "Claude delegated execution needs a bound tool host");
    }
    const directory = await mkdtemp(join(tmpdir(), "wa-claude-"));
    try {
      const configPath = join(directory, "mcp.json");
      await writeFile(configPath, JSON.stringify({
        mcpServers: {
          [host.name]: {
            command: host.command.command,
            args: [...host.command.args],
            ...(host.command.env === undefined ? {} : { env: { ...host.command.env } }),
          },
        },
      }), { mode: 0o600 });
      const prompt = request.systemPrompt === undefined
        ? request.prompt
        : `${request.systemPrompt}\n\n${request.prompt}`;
      const args = buildClaudeAgentArgs({ model: this.model, host, configPath, prompt });
      const result = await this.runner.run({
        command: "claude",
        args,
        ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
        isolateProcessGroup: true,
        ...(signal === undefined ? {} : { signal }),
      });
      if (result.exitCode !== 0) {
        let detail = truncateBytes(redactText(result.stderr.trim()), 500).text;
        try {
          const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
          if (typeof parsed.result === "string" && parsed.result.trim() !== "") {
            detail = truncateBytes(redactText(parsed.result), 500).text;
          } else if (typeof parsed.error === "string" && parsed.error.trim() !== "") {
            detail = truncateBytes(redactText(parsed.error), 500).text;
          }
          if (detail === "" && typeof parsed.subtype === "string" && parsed.subtype !== "") {
            detail = truncateBytes(redactText(parsed.subtype), 500).text;
          }
        } catch { /* fall back to stderr */ }
        throw new CheckFailure("agent-request", `claude failed with exit code ${result.exitCode}${detail === "" ? "" : `: ${detail}`}`);
      }
      const parsed = parseClaudeResult(result.stdout);
      return { text: parsed.text, model: this.model, provider: this.id, ...(parsed.usage === undefined ? {} : { usage: parsed.usage }) };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

export class AgentProvider extends CliProvider {
  readonly id = "agent";
  readonly model = "configured-agent";

  constructor(
    private readonly env: Environment,
    runner: ProcessRunner,
  ) {
    super(runner);
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const command = this.env.get("WA_MODEL_AGENT_COMMAND");
    if (command === undefined || command.trim() === "") {
      throw new InputError("credential", "Set WA_MODEL_AGENT_COMMAND to an executable or wrapper");
    }
    const rawArgs = this.env.get("WA_MODEL_AGENT_ARGS");
    let args: string[] = [];
    if (rawArgs !== undefined && rawArgs.trim() !== "") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawArgs) as unknown;
      } catch {
        throw new InputError("agent-args", "WA_MODEL_AGENT_ARGS must be a JSON array of strings");
      }
      if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
        throw new InputError("agent-args", "WA_MODEL_AGENT_ARGS must be a JSON array of strings");
      }
      args = parsed;
    }

    const directory = await mkdtemp(join(tmpdir(), "wa-agent-"));
    try {
      const result = await this.runner.run({
        command,
        args,
        cwd: directory,
        input: request.system === undefined ? request.prompt : `${request.system}\n\n${request.prompt}`,
        ...(signal === undefined ? {} : { signal }),
      });
      if (result.exitCode !== 0) {
        const detail = truncateBytes(redactText(result.stderr.trim()), 500).text;
        throw new CheckFailure(
          "model-request",
          `${command} failed with exit code ${result.exitCode}${detail === "" ? "" : `: ${detail}`}`,
        );
      }
      const text = result.stdout.trim();
      if (text === "") throw new CheckFailure("model-empty", `${command} returned an empty completion`);
      return { text, model: this.model, provider: this.id };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

function claudeMcpIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_");
}

export function buildClaudeAgentArgs(options: { model: string; host: DelegatedAgentRequest["toolHost"]; configPath: string; prompt: string }): string[] {
  const server = claudeMcpIdentifier(options.host.name);
  const allowed = options.host.tools
    .map((tool) => `mcp__${server}__${claudeMcpIdentifier(tool.name)}`)
    .join(",");
  // 2.0.28 flags only: --setting-sources "" disables user/project/local
  // settings (managed policy still applies and cannot be disabled), and
  // --strict-mcp-config fails closed when enterprise-managed MCP config exists.
  const args = [
    "-p",
    "--output-format", "json",
    "--permission-mode", "default",
    "--setting-sources", "",
    "--strict-mcp-config",
    "--mcp-config", options.configPath,
    "--allowedTools", allowed,
    "--disallowedTools", CLAUDE_BUILTIN_TOOL_DENYLIST,
  ];
  if (options.model !== "claude-default") args.push("--model", options.model);
  args.push(options.prompt);
  return args;
}

export function parseClaudeResult(stdout: string): { text: string; usage?: ModelUsage } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    throw new CheckFailure("agent-response", "claude returned invalid JSON agent output");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new CheckFailure("agent-response", "claude returned an invalid agent result");
  }
  const object = parsed as Record<string, unknown>;
  if (object.type !== undefined && object.type !== "result") {
    throw new CheckFailure("agent-response", `claude returned unexpected output type "${String(object.type)}"`);
  }
  if (typeof object.subtype === "string" && object.subtype !== "success") {
    const detail = typeof object.result === "string" ? object.result : object.subtype;
    throw new CheckFailure("agent-request", `claude ${object.subtype}: ${truncateBytes(redactText(detail), 500).text}`);
  }
  if (object.is_error === true) {
    const detail = typeof object.result === "string" && object.result.trim() !== ""
      ? object.result
      : typeof object.error === "string" ? object.error : "Claude reported an error";
    throw new CheckFailure("agent-request", `claude error: ${truncateBytes(redactText(detail), 500).text}`);
  }
  if (typeof object.result !== "string") {
    throw new CheckFailure("agent-response", "claude result text is missing");
  }
  const usage = parseClaudeUsage(object);
  return { text: object.result, ...(usage === undefined ? {} : { usage }) };
}

function usageFromRaw(raw: Record<string, unknown>): { input: number; output: number; cacheRead?: number; cacheWrite?: number } | undefined {
  const input = typeof raw.input_tokens === "number" ? raw.input_tokens : typeof raw.inputTokens === "number" ? raw.inputTokens : undefined;
  const output = typeof raw.output_tokens === "number" ? raw.output_tokens : typeof raw.outputTokens === "number" ? raw.outputTokens : undefined;
  if (input === undefined || output === undefined) return undefined;
  const cacheRead = typeof raw.cache_read_input_tokens === "number"
    ? raw.cache_read_input_tokens
    : typeof raw.cacheReadInputTokens === "number" ? raw.cacheReadInputTokens : undefined;
  const cacheWrite = typeof raw.cache_creation_input_tokens === "number"
    ? raw.cache_creation_input_tokens
    : typeof raw.cacheCreationInputTokens === "number"
      ? raw.cacheCreationInputTokens
      : typeof raw.cacheWriteInputTokens === "number"
        ? raw.cacheWriteInputTokens
        : undefined;
  return { input, output, ...(cacheRead === undefined ? {} : { cacheRead }), ...(cacheWrite === undefined ? {} : { cacheWrite }) };
}

function parseClaudeUsage(object: Record<string, unknown>): ModelUsage | undefined {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let requests = 0;
  let seen = false;
  let actualModel: string | undefined;
  const perModel = object.modelUsage;
  if (typeof perModel === "object" && perModel !== null) {
    for (const [modelName, raw] of Object.entries(perModel as Record<string, unknown>)) {
      if (typeof raw !== "object" || raw === null) continue;
      const usage = usageFromRaw(raw as Record<string, unknown>);
      if (usage === undefined) continue;
      seen = true;
      actualModel ??= modelName;
      input += usage.input;
      output += usage.output;
      cacheRead += usage.cacheRead ?? 0;
      cacheWrite += usage.cacheWrite ?? 0;
      requests += 1;
    }
  }
  if (!seen && typeof object.usage === "object" && object.usage !== null) {
    const usage = usageFromRaw(object.usage as Record<string, unknown>);
    if (usage !== undefined) {
      seen = true;
      input = usage.input;
      output = usage.output;
      cacheRead = usage.cacheRead ?? 0;
      cacheWrite = usage.cacheWrite ?? 0;
      requests = 1;
    }
  }
  if (!seen) return undefined;
  const cost = typeof object.total_cost_usd === "number" ? object.total_cost_usd : undefined;
  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    requests,
    ...(actualModel === undefined ? {} : { actualModel }),
    ...(cost === undefined ? {} : { providerCostUsd: cost }),
  };
}

export function parseCodexJsonl(stdout: string): { text: string; usage?: ModelUsage } {
  let text = "";
  let usage: ModelUsage | undefined;
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (event.type === "turn.failed" || event.type === "error") {
      const error = event.error ?? event.message;
      const message = typeof error === "object" && error !== null && "message" in error
        ? String((error as { message?: unknown }).message)
        : error !== undefined ? String(error) : "codex turn failed";
      throw new CheckFailure("agent-request", truncateBytes(redactText(message), 500).text);
    }
    if (event.type === "item.completed" && typeof event.item === "object" && event.item !== null) {
      const item = event.item as Record<string, unknown>;
      if (item.type === "agent_message" && typeof item.text === "string") text = item.text;
    }
    if (event.type === "turn.completed" && typeof event.usage === "object" && event.usage !== null) {
      const raw = event.usage as Record<string, unknown>;
      if (typeof raw.input_tokens === "number" && typeof raw.output_tokens === "number") {
        const cached = typeof raw.cached_input_tokens === "number" ? raw.cached_input_tokens : undefined;
        usage = {
          inputTokens: Math.max(0, raw.input_tokens - (cached ?? 0)),
          outputTokens: raw.output_tokens,
          requests: 1,
          ...(cached === undefined ? {} : { cacheReadTokens: cached }),
        };
      }
    }
  }
  return { text, ...(usage === undefined ? {} : { usage }) };
}

export async function probeCliCapabilities(
  provider: "claude" | "codex" | "opencode",
  runner: ProcessRunner,
): Promise<{ agentExecution: CapabilityResult; usageReporting: CapabilityResult }> {
  try {
    if (provider === "opencode") {
      const result = await runner.run({ command: "opencode", args: ["run", "--help"], timeoutMs: 5_000 });
      const help = `${result.stdout}\n${result.stderr}`;
      const required = ["--standalone", "--format", "--model"];
      const missing = required.filter((flag) => !help.includes(flag));
      return {
        agentExecution: result.exitCode === 0 && missing.length === 0
          ? { status: "supported", source: "adapter", reason: "OpenCode CLI supports standalone structured runs and project MCP configuration" }
          : { status: "unsupported", source: "adapter", reason: `OpenCode CLI missing required flags: ${missing.join(", ") || `exit ${result.exitCode}`}` },
        usageReporting: { status: "unknown", source: "unknown", reason: "OpenCode JSON usage output is not assumed" },
      };
    }
    const helpArgs = provider === "codex" ? ["exec", "--help"] : ["--help"];
    const result = await runner.run({ command: provider, args: helpArgs, timeoutMs: 5_000 });
    const help = `${result.stdout}\n${result.stderr}`;
    const required = provider === "codex"
      ? ["--ignore-user-config", "--strict-config", "--sandbox", "--ephemeral", "--json", "--skip-git-repo-check"]
      : ["--print", "--output-format", "--mcp-config", "--strict-mcp-config", "--setting-sources", "--allowedTools", "--disallowedTools", "--permission-mode"];
    const missing = required.filter((flag) => !help.includes(flag));
    if (result.exitCode !== 0 || missing.length > 0) {
      return {
        agentExecution: { status: "unsupported", source: "adapter", reason: `${provider} CLI cannot enforce required flags: ${missing.join(", ") || `exit ${result.exitCode}`}` },
        usageReporting: { status: "unknown", source: "unknown" },
      };
    }
    return {
      agentExecution: {
        status: "supported",
        source: "adapter",
        reason: provider === "codex"
          ? "Codex CLI exposes ephemeral config overrides, strict config, read-only sandbox and JSON events"
          : "Claude CLI exposes strict ephemeral MCP and tool permission flags",
      },
      usageReporting: { status: "unknown", source: "unknown", reason: "CLI usage fields are parsed when reported but not guaranteed" },
    };
  } catch (error) {
    return {
      agentExecution: { status: "unsupported", source: "adapter", reason: `${provider} CLI probe failed: ${error instanceof Error ? error.message : String(error)}` },
      usageReporting: { status: "unknown", source: "unknown" },
    };
  }
}
