import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Environment } from "../../core/environment.js";
import { CheckFailure, InputError } from "../../core/errors.js";
import { redactText, truncateBytes } from "../../core/text.js";
import type { ModelProvider, ModelRequest, ModelResponse } from "../../domain/model.js";
import type { ProcessRunner } from "../process/NodeProcessRunner.js";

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

export class CodexProvider extends CliProvider {
  readonly id = "codex";

  constructor(
    runner: ProcessRunner,
    readonly model = "codex-default",
  ) {
    super(runner);
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const prompt = request.system === undefined
      ? request.prompt
      : `${request.system}\n\n${request.prompt}`;
    const args = ["exec", "--sandbox", "read-only"];
    if (this.model !== "codex-default") args.push("--model", this.model);
    args.push(prompt);
    return this.run("codex", args, undefined, signal);
  }
}

export class ClaudeProvider extends CliProvider {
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
    const args = ["-p", "--output-format", "text", "--permission-mode", "plan"];
    if (this.model !== "claude-default") args.push("--model", this.model);
    args.push(prompt);
    return this.run("claude", args, undefined, signal);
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
