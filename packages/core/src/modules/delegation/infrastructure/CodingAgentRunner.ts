import type {
  CodingAgentRunRequest,
  CodingAgentRunner,
} from "../application/runner.js";
import type { ProcessResult, ProcessRunner } from "../../../platform/process.js";
import { claudePrintCommand, codexExecCommand } from "../../../infrastructure/providers/AgentCliCommands.js";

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
