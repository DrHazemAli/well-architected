import { AssetLocator } from "../infrastructure/assets/AssetLocator.js";
import { CliCodingAgentRunner } from "../modules/delegation/infrastructure/CodingAgentRunner.js";
import { ClaudeLifecycle } from "../modules/lifecycle/api/index.js";
import { BundledSkillRepository, SkillRouter } from "../modules/skills/api/index.js";
import { GateRunner } from "../modules/gate/api/index.js";
import { GuardRunner } from "../modules/guardrails/api/index.js";
import { JsonlAuditLog } from "../modules/guardrails/infrastructure/JsonlAuditLog.js";
import { HandoffCapturer } from "../modules/handoff/api/index.js";
import { MemoryService } from "../modules/memory/api/index.js";
import { PGliteMemoryRepository } from "../modules/memory/infrastructure/PGliteMemoryRepository.js";
import { Delegator } from "../modules/delegation/api/index.js";
import { RecoveryStore } from "../infrastructure/state/RecoveryStore.js";
import { TemplateRepository } from "../modules/create/infrastructure/TemplateRepository.js";
import { ProjectInspector } from "../modules/create/infrastructure/ProjectInspector.js";
import { joinPath } from "../kernel/paths.js";
import { waStateDir } from "../platform/environment.js";
import { FoundationRoot } from "./FoundationRoot.js";
import { WikiService } from "../modules/wiki/api/index.js";

/**
 * Shared Node composition for full application hosts. It owns the reusable
 * module services and adapters so CLI, Studio and other driving adapters do
 * not duplicate wiring; hosts only compose their own driving surfaces.
 */
export class ApplicationRoot extends FoundationRoot {
  readonly assets = new AssetLocator();
  readonly skills = new BundledSkillRepository(this.files, this.assets);
  readonly router = new SkillRouter();
  readonly capturer = new HandoffCapturer(this.git, this.clock);
  readonly recovery = new RecoveryStore(this.files, joinPath(waStateDir(this.env), "recovery"));
  readonly memory = new MemoryService(
    this.files,
    this.git,
    this.env,
    this.clock,
    (dataDir, repoRoot) => PGliteMemoryRepository.open(dataDir, repoRoot),
    this.scheduler,
  );
  readonly delegator = new Delegator(
    new CliCodingAgentRunner(this.runner),
    this.files,
    this.capturer,
    this.recovery,
    this.clock,
  );
  readonly lifecycle = new ClaudeLifecycle(
    this.files,
    this.capturer,
    this.recovery,
    this.delegator,
    this.clock,
  );
  readonly guardRunner = new GuardRunner(
    this.git,
    this.files,
    this.providers,
    (path) => new JsonlAuditLog(this.files, path),
    this.clock,
  );
  readonly gateRunner = new GateRunner(this.git, this.files, this.runner, this.skills);
  readonly templates = new TemplateRepository(this.assets, this.files);
  readonly inspector = new ProjectInspector();
  readonly wiki = new WikiService({
    files: this.files,
    git: this.git,
    env: this.env,
    clock: this.clock,
    runner: this.runner,
    providers: this.providers,
    modelConfig: this.modelConfig,
    config: this.configService,
    usageAccounting: this.usageAccounting,
    version: "1.0.2",
  });
}
