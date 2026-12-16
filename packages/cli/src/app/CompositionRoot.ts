import { join } from "node:path";

import { AgentAuditCommand, AgentEvaluateCommand, AgentReviewCommand } from "../commands/agent.js";
import { BackendsCommand } from "../commands/backends.js";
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
import { SystemClock } from "../core/clock.js";
import { ProcessEnvironment, waStateDir } from "../core/environment.js";
import { NodeFileStore } from "../infrastructure/files/NodeFileStore.js";
import { ProjectInspector } from "../infrastructure/create/ProjectInspector.js";
import { TemplateRepository } from "../infrastructure/create/TemplateRepository.js";
import { GitCliRepository } from "../infrastructure/git/GitCliRepository.js";
import { PGliteMemoryRepository } from "../infrastructure/memory/PGliteMemoryRepository.js";
import { NodeProcessRunner } from "../infrastructure/process/NodeProcessRunner.js";
import { ModelProviderFactory } from "../infrastructure/providers/ModelProviderFactory.js";
import { RecoveryStore } from "../infrastructure/state/RecoveryStore.js";
import { BundledSkillRepository, SkillRouter, type SkillRepository } from "../domain/skills/index.js";
import { HandoffCapturer } from "../domain/handoff/index.js";
import { Delegator } from "../domain/delegation/index.js";
import { ClaudeLifecycle } from "../domain/lifecycle/index.js";
import { MemoryService } from "../domain/memory/service.js";
import { AssetLocator } from "../runtime/assets.js";
import { CommandRegistry } from "./CommandRegistry.js";

/**
 * The only place that constructs adapters. Commands receive narrow interfaces,
 * so tests can substitute a file store, process runner, or provider factory
 * without touching argument parsing or output shaping.
 */
export class CompositionRoot {
  readonly files = new NodeFileStore();
  readonly clock = new SystemClock();
  readonly env = new ProcessEnvironment();
  readonly runner = new NodeProcessRunner();
  readonly git = new GitCliRepository(this.runner);
  readonly providers = new ModelProviderFactory(this.env, this.runner);
  readonly registry: CommandRegistry;
  readonly skills: SkillRepository;

  constructor() {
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
    const delegator = new Delegator(this.runner, this.files, capturer, recovery, this.clock);
    const lifecycle = new ClaudeLifecycle(this.files, capturer, recovery, delegator, this.clock);
    const guardRunner = new GuardRunner(this.git, this.files, this.providers, this.clock);
    const templates = new TemplateRepository(assets, this.files);
    const inspector = new ProjectInspector();

    const commands: Command[] = [
      new CreateCommand(templates, inspector),
      new BackendsCommand(this.providers),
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
      new McpCommand(memory, this.providers),
      new GuardCheckCommand(guardRunner),
      new GuardPreToolCommand(guardRunner),
      new ClaudeStopCommand(lifecycle),
      new ClaudeUsageCommand(lifecycle),
    ];
    this.registry = new CommandRegistry(commands);
  }

  execution(
    base: Pick<CommandExecution, "input" | "output" | "signal" | "cwd" | "version">,
  ): CommandExecution {
    return {
      ...base,
      env: this.env,
      files: this.files,
    };
  }
}
