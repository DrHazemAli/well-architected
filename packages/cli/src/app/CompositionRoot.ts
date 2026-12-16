import { join } from "node:path";

import { waStateDir } from "../core/environment.js";
import { FoundationRoot } from "./FoundationRoot.js";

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
import { GuardRunner } from "../commands/guardSupport.js";
import { HandoffCommand } from "../commands/handoff.js";
import { ClaudeStopCommand, ClaudeUsageCommand } from "../commands/lifecycle.js";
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
import { ProjectInspector } from "../infrastructure/create/ProjectInspector.js";
import { TemplateRepository } from "../infrastructure/create/TemplateRepository.js";
import { PGliteMemoryRepository } from "../infrastructure/memory/PGliteMemoryRepository.js";
import { CliCodingAgentRunner } from "../infrastructure/providers/CodingAgentRunner.js";
import { RecoveryStore } from "../infrastructure/state/RecoveryStore.js";
import { BundledSkillRepository, SkillRouter, type SkillRepository } from "../domain/skills/index.js";
import { HandoffCapturer } from "../domain/handoff/index.js";
import { Delegator } from "../domain/delegation/index.js";
import { ClaudeLifecycle } from "../domain/lifecycle/index.js";
import { MemoryService } from "../domain/memory/service.js";
import { AssetLocator } from "../infrastructure/assets/AssetLocator.js";
import { CommandRegistry } from "../commands/CommandRegistry.js";
import { NodeInputReader } from "../infrastructure/process/NodeInputReader.js";
import { ConsoleOutput, type OutputWriter } from "../core/output.js";
import type { InputReader } from "../core/input.js";
import { NodePromptFactory } from "../infrastructure/create/NodePromptFactory.js";
import { JsonlAuditLog } from "../infrastructure/state/RecoveryStore.js";
import { Shell, type ShellHost } from "../terminal/Shell.js";
import type { Readable } from "node:stream";

/**
 * The only place that constructs adapters. Commands receive narrow interfaces,
 * so tests can substitute a file store, process runner, or provider factory
 * without touching argument parsing or output shaping.
 */
export class CompositionRoot extends FoundationRoot {
  readonly registry: CommandRegistry;
  readonly skills: SkillRepository;

  constructor() {
    super();
    const assets = new AssetLocator();
    const skills = new BundledSkillRepository(this.files, assets);
    this.skills = skills;
    const router = new SkillRouter();
    const capturer = new HandoffCapturer(this.git);
    const recovery = new RecoveryStore(this.files, join(waStateDir(this.env), "recovery"));
    const memory = new MemoryService(
      this.files,
      this.git,
      this.env,
      this.clock,
      (dataDir, repoRoot) => PGliteMemoryRepository.open(dataDir, repoRoot),
    );
    const delegator = new Delegator(new CliCodingAgentRunner(this.runner), this.files, capturer, recovery, this.clock);
    const lifecycle = new ClaudeLifecycle(this.files, capturer, recovery, delegator, this.clock);
    const guardRunner = new GuardRunner(
      this.git,
      this.files,
      this.providers,
      (path) => new JsonlAuditLog(this.files, path),
      this.clock,
    );
    const templates = new TemplateRepository(assets, this.files);
    const inspector = new ProjectInspector();

    const commands: Command[] = [
      new CreateCommand(templates, inspector, new NodePromptFactory()),
      new BackendsCommand(this.providers),
      new ConfigShowCommand(this.configService),
      new ConfigSetCommand(this.configService),
      new ConfigValidateCommand(this.configService),
      new ConfigAgentCommand(this.configService, this.modelConfig),
      new ConfigPricingCommand(this.configService, this.modelConfig),
      new ConfigPricingSetCommand(this.configService),
      new ConfigPricingRemoveCommand(this.configService),
      new ExitCommand(),
      new SkillsRouteCommand(skills, router),
      new SkillsListCommand(skills),
      new SkillsShowCommand(skills),
      new SkillsBriefCommand(skills),
      new SkillsCategoriesCommand(skills),
      new CheckListCommand(skills),
      new CheckPlanCommand(skills, router),
      new CheckRunCommand(skills, this.runner),
      new GateInitCommand(this.git),
      new GateCheckCommand(skills, this.git, this.runner),
      new LeaksInitCommand(this.git),
      new LeaksScanCommand(skills, this.git, this.runner),
      new PlanInitCommand(templates, this.git),
      new PlanBriefCommand(this.git),
      new PlanCheckCommand(skills, this.git, this.runner),
      new PlanVerifyCommand(skills, this.git, this.runner),
      new PlanGuardCommand(skills, this.git, this.runner, this.providers),
      new AgentEvaluateCommand(),
      new AgentReviewCommand(),
      new AgentAuditCommand(),
      new HandoffCommand(capturer, this.providers, memory),
      new DelegateCommand(delegator),
      new MemoryInitCommand(memory),
      new MemoryAddCommand(memory, this.git),
      new MemorySearchCommand(memory, this.providers),
      new MemoryGetCommand(memory),
      new MemoryForgetCommand(memory),
      new MemoryPromptHookCommand(memory, this.providers),
      new McpCommand(memory, this.providers, async (options) => {
        const { McpServer } = await import("../mcp/McpServer.js");
        await new McpServer(options).run();
      }),
      new GuardCheckCommand(guardRunner),
      new GuardPreToolCommand(guardRunner),
      new ClaudeStopCommand(lifecycle),
      new ClaudeUsageCommand(lifecycle),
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
      config: this.configService,
      modelConfig: this.modelConfig,
    };
  }
}
