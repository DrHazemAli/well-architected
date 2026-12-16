import { SystemClock, SystemScheduler } from "../infrastructure/clock.js";
import { redactText } from "../kernel/text.js";
import { ProcessEnvironment } from "../infrastructure/environment.js";
import { ConfigService } from "../platform/config/ConfigService.js";
import { ModelConfigService } from "../platform/config/ModelConfigService.js";
import { modelConfigSections } from "../platform/config/ModelConfigService.js";
import { wikiConfigSections } from "../modules/wiki/api/index.js";
import type { ModelProviderRegistry } from "../platform/model.js";
import { BoundedToolExecutor } from "../platform/tools/ToolExecutor.js";
import { UsageAccountingProviderRegistry } from "../platform/usage/UsageAccountingRegistry.js";
import { UsageAccountingService } from "../platform/usage/accounting.js";
import { YamlConfigRepository } from "../infrastructure/config/YamlConfigRepository.js";
import { NodeFileStore } from "../infrastructure/files/NodeFileStore.js";
import { GitCliRepository } from "../infrastructure/git/GitCliRepository.js";
import { BoundedMcpToolset, type BoundedToolHost } from "../infrastructure/mcp/BoundedMcpToolset.js";
import type { McpToolset } from "../infrastructure/mcp/contracts.js";
import { NodeProcessRunner } from "../infrastructure/process/NodeProcessRunner.js";
import { ModelProviderFactory } from "../infrastructure/providers/ModelProviderFactory.js";
import { WorkerTaskRunner } from "../infrastructure/tools/WorkerTaskRunner.js";
import { JsonlUsageLedgerRepository } from "../infrastructure/usage/JsonlUsageLedgerRepository.js";

/**
 * Shared foundation composition used by the full CLI root and lightweight
 * entrypoints such as the bounded MCP tool host.
 */
export class FoundationRoot {
  readonly files = new NodeFileStore();
  readonly clock = new SystemClock();
  readonly scheduler = new SystemScheduler();
  readonly env = new ProcessEnvironment();
  readonly runner = new NodeProcessRunner();
  readonly isolationRunner = new WorkerTaskRunner();
  readonly git = new GitCliRepository(this.runner);
  readonly configRepository: YamlConfigRepository;
  readonly configService: ConfigService;
  readonly modelConfig: ModelConfigService;
  readonly toolExecutor: BoundedToolExecutor;
  readonly usageLedger: JsonlUsageLedgerRepository;
  readonly usageAccounting: UsageAccountingService;
  readonly providers: ModelProviderRegistry;

  constructor() {
    this.configRepository = new YamlConfigRepository(this.files, this.env, this.clock, this.scheduler);
    this.configService = new ConfigService(
      this.configRepository,
      new Map([...modelConfigSections(), ...wikiConfigSections()]),
    );
    this.modelConfig = new ModelConfigService(this.configService);
    this.toolExecutor = new BoundedToolExecutor({
      scheduler: this.scheduler,
      isolation: this.isolationRunner,
    });
    this.usageLedger = new JsonlUsageLedgerRepository(this.files, this.env, this.clock, { scheduler: this.scheduler });
    this.usageAccounting = new UsageAccountingService(
      this.usageLedger,
      (cwd) => this.modelConfig.pricing(cwd),
      this.clock,
    );
    this.providers = new UsageAccountingProviderRegistry(
      new ModelProviderFactory(this.env, this.runner),
      this.usageAccounting,
      () => this.env.cwd(),
      {
        onAccountingError: (error, context) => {
          const message = redactText(error instanceof Error ? error.message : String(error));
          process.stderr.write(`warning: usage accounting failed for ${context.provider}/${context.model}: ${message}\n`);
        },
      },
    );
  }

  createBoundedMcpToolset(host: BoundedToolHost): McpToolset {
    return new BoundedMcpToolset(host, this.toolExecutor, this.clock);
  }
}
