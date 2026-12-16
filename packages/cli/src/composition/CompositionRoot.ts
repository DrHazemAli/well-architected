import { ApplicationRoot, McpServer, WikiMcpServer } from "@well-architected/core/node";

import { AgentAuditCommand, AgentEvaluateCommand, AgentReviewCommand } from "../commands/agent.js";
import { BackendsCommand } from "../commands/backends.js";
import {
  ConfigAgentCommand,
  ConfigPricingCommand,
  ConfigPricingRemoveCommand,
  ConfigPricingSetCommand,
  ConfigSetCommand,
  ConfigShowCommand,
  ConfigValidateCommand,
} from "../commands/config.js";
import { CheckListCommand, CheckPlanCommand, CheckRunCommand } from "../commands/check.js";
import { CreateCommand } from "../commands/create.js";
import { DelegateCommand } from "../commands/delegate.js";
import { ExitCommand } from "../commands/exit.js";
import { GateCheckCommand, GateInitCommand } from "../commands/gate.js";
import { LeaksInitCommand, LeaksScanCommand } from "../commands/leaks.js";
import { PlanBriefCommand } from "../commands/planBrief.js";
import { PlanCheckCommand } from "../commands/planCheck.js";
import { PlanGuardCommand } from "../commands/planGuard.js";
import { PlanInitCommand } from "../commands/planInit.js";
import { PlanVerifyCommand } from "../commands/planVerify.js";
import { GuardCheckCommand, GuardPreToolCommand } from "../commands/guard.js";
import { HandoffCommand } from "../commands/handoff.js";
import { ClaudeStopCommand, ClaudeUsageCommand } from "../commands/lifecycle.js";
import { WikiAnalyzeCommand, WikiGenerateCommand, WikiMcpCommand, WikiTechDocsCommand } from "../commands/wiki.js";
import { McpCommand } from "../commands/mcp.js";
import {
  MemoryAddCommand,
  MemoryForgetCommand,
  MemoryGetCommand,
  MemoryInitCommand,
  MemoryPromptHookCommand,
  MemorySearchCommand,
} from "../commands/memory.js";
import {
  SkillsBriefCommand,
  SkillsCategoriesCommand,
  SkillsListCommand,
  SkillsRouteCommand,
  SkillsShowCommand,
} from "../commands/skills.js";
import type { Command, CommandExecution } from "../commands/types.js";
import { CommandRegistry } from "../commands/CommandRegistry.js";
import { NodeInputReader } from "../terminal/NodeInputReader.js";
import { ConsoleOutput } from "../terminal/ConsoleOutput.js";
import type { OutputWriter } from "../commands/output.js";
import type { InputReader } from "../commands/input.js";
import { NodePromptFactory } from "../terminal/NodePromptFactory.js";
import { Shell, type ShellHost } from "../terminal/Shell.js";
import type { Readable } from "node:stream";

/**
 * CLI driving adapter composition. Shared module services and Node adapters
 * come from Core's ApplicationRoot; this class only wires CLI commands and
 * terminal adapters.
 */
export class CompositionRoot extends ApplicationRoot {
  readonly registry: CommandRegistry;

  constructor() {
    super();
    const commands: Command[] = [
      new CreateCommand(this.templates, this.inspector, new NodePromptFactory()),
      new BackendsCommand(this.providers),
      new ConfigShowCommand(this.configService),
      new ConfigSetCommand(this.configService),
      new ConfigValidateCommand(this.configService),
      new ConfigAgentCommand(this.configService, this.modelConfig),
      new ConfigPricingCommand(this.configService, this.modelConfig),
      new ConfigPricingSetCommand(this.configService),
      new ConfigPricingRemoveCommand(this.configService),
      new ExitCommand(),
      new SkillsRouteCommand(this.skills, this.router),
      new SkillsListCommand(this.skills),
      new SkillsShowCommand(this.skills),
      new SkillsBriefCommand(this.skills),
      new SkillsCategoriesCommand(this.skills),
      new CheckListCommand(this.skills),
      new CheckPlanCommand(this.skills, this.router),
      new CheckRunCommand(this.skills, this.runner),
      new GateInitCommand(this.git),
      new GateCheckCommand(this.gateRunner),
      new LeaksInitCommand(this.git),
      new LeaksScanCommand(this.skills, this.git, this.runner),
      new PlanInitCommand(this.templates, this.git),
      new PlanBriefCommand(this.git),
      new PlanCheckCommand(this.skills, this.git, this.runner),
      new PlanVerifyCommand(this.skills, this.git, this.runner),
      new PlanGuardCommand(this.skills, this.git, this.runner, this.providers),
      new AgentEvaluateCommand(),
      new AgentReviewCommand(),
      new AgentAuditCommand(),
      new HandoffCommand(this.capturer, this.providers, this.memory),
      new DelegateCommand(this.delegator),
      new MemoryInitCommand(this.memory),
      new MemoryAddCommand(this.memory, this.git),
      new MemorySearchCommand(this.memory, this.providers),
      new MemoryGetCommand(this.memory),
      new MemoryForgetCommand(this.memory),
      new MemoryPromptHookCommand(this.memory, this.providers),
      new McpCommand(this.memory, this.providers, async (options) => {
        await new McpServer(options).run();
      }),
      new GuardCheckCommand(this.guardRunner),
      new GuardPreToolCommand(this.guardRunner),
      new ClaudeStopCommand(this.lifecycle),
      new ClaudeUsageCommand(this.lifecycle),
      new WikiGenerateCommand(this.wiki),
      new WikiAnalyzeCommand(this.wiki),
      new WikiTechDocsCommand(this.wiki),
      new WikiMcpCommand(async (execution) => {
        await new WikiMcpServer({
          toolsetOptions: {
            service: this.wiki,
            files: this.files,
            clock: this.clock,
            version: execution.version,
          },
        }).run();
      }),
    ];
    this.registry = new CommandRegistry(commands);
  }

  createInput(): InputReader {
    return new NodeInputReader();
  }

  createOutput(options: { color?: boolean | undefined; env: NodeJS.ProcessEnv }): OutputWriter {
    return new ConsoleOutput(undefined, undefined, undefined, options);
  }

  createShell(
    host: ShellHost,
    output: OutputWriter,
    terminal?: Readable,
    env: NodeJS.ProcessEnv = process.env,
  ): Shell {
    return new Shell(host, output, terminal, env);
  }

  execution(
    base: Pick<CommandExecution, "input" | "output" | "signal" | "cwd" | "version">,
  ): CommandExecution {
    return {
      ...base,
      env: this.env,
      files: this.files,
      scheduler: this.scheduler,
      config: this.configService,
      modelConfig: this.modelConfig,
    };
  }
}
