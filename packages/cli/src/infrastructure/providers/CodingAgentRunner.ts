import type {
  CodingAgentRunRequest,
  CodingAgentRunner,
} from "../../domain/delegation/runner.js";
import type { ProcessResult, ProcessRunner } from "../../domain/process.js";
import { claudePrintCommand, codexExecCommand } from "./AgentCliCommands.js";

export class CliCodingAgentRunner implements CodingAgentRunner {
  constructor(private readonly runner: ProcessRunner) {}

  async run(request: CodingAgentRunRequest): Promise<ProcessResult> {
    const spec = request.agent === "codex"
      ? codexExecCommand(undefined, request.write ? "workspace-write" : "read-only", request.task)
      : claudePrintCommand(undefined, request.write ? "acceptEdits" : "plan", request.task);
    return this.runner.run({
      command: spec.command,
      args: spec.args,
      cwd: request.repo,
      isolateProcessGroup: true,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.onStdout === undefined ? {} : { onStdout: request.onStdout }),
      ...(request.onStderr === undefined ? {} : { onStderr: request.onStderr }),
    });
  }
}
