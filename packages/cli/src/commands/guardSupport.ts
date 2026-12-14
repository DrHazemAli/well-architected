import type { Clock } from "../core/clock.js";
import type { FileStore } from "../core/files.js";
import type { GitRepository } from "../infrastructure/git/GitCliRepository.js";
import type { ModelProviderFactory } from "../infrastructure/providers/ModelProviderFactory.js";
import type { ModelProvider, ModelSelection } from "../domain/model.js";
import { JsonlAuditLog } from "../infrastructure/state/RecoveryStore.js";
import {
  auditRecord,
  type GuardAction,
  type GuardDecision,
  type PinnedPlan,
} from "../domain/guardrails/index.js";
import { GuardEvaluator } from "../domain/guardrails/GuardEvaluator.js";

export interface GuardRunOptions {
  action: GuardAction;
  repo: string;
  deniedTools: readonly string[];
  planPath?: string;
  planRef?: string;
  providerSelection?: ModelSelection;
  enforce: boolean;
  auditLog?: string;
  client?: string;
  signal?: AbortSignal;
}

export interface GuardRunResult {
  decision: GuardDecision;
  plan: PinnedPlan | null;
  auditError: string | null;
}

/** Shared command logic so `check` and `pre-tool` cannot diverge on policy. */
export class GuardRunner {
  private readonly evaluator: GuardEvaluator;

  constructor(
    git: GitRepository,
    private readonly files: FileStore,
    private readonly providers: ModelProviderFactory,
    private readonly clock: Clock,
  ) {
    this.evaluator = new GuardEvaluator(git, files);
  }

  async run(options: GuardRunOptions): Promise<GuardRunResult> {
    let provider: ModelProvider | undefined;
    let providerSetupError: string | undefined;
    if (options.providerSelection !== undefined) {
      try {
        provider = this.providers.create(options.providerSelection);
      } catch (error) {
        providerSetupError = error instanceof Error ? error.message : String(error);
      }
    }

    const evaluation = await this.evaluator.evaluate({
      action: options.action,
      repo: options.repo,
      deniedTools: options.deniedTools,
      ...(options.planPath === undefined ? {} : { planPath: options.planPath }),
      ...(options.planRef === undefined ? {} : { planRef: options.planRef }),
      ...(provider === undefined ? {} : { provider }),
      ...(providerSetupError === undefined ? {} : { providerSetupError }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });

    let decision = evaluation.decision;
    let auditError: string | null = null;
    if (options.auditLog !== undefined) {
      try {
        const log = new JsonlAuditLog(
          // GuardRunner only receives the FileStore for the audit adapter.
          this.files,
          options.auditLog,
        );
        await log.append(
          auditRecord({
            action: options.action,
            decision,
            enforce: options.enforce,
            ...(evaluation.plan === null ? {} : { plan: evaluation.plan }),
            ...(options.client === undefined ? {} : { client: options.client }),
            timestamp: this.clock.now().toISOString(),
          }),
        );
      } catch (error) {
        auditError = error instanceof Error ? error.message : String(error);
        decision = {
          ...decision,
          verdict: "review",
          category: "policy",
          reason: `Guard audit log failed: ${auditError}`,
          source: "deterministic",
        };
      }
    }

    return { decision, plan: evaluation.plan, auditError };
  }
}
