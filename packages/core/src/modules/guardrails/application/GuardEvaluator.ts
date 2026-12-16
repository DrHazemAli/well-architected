import { UsageError } from "../../../kernel/errors.js";
import { redactText } from "../../../kernel/text.js";
import type { FileStore } from "../../../kernel/files.js";
import type { GitRepository } from "../../../platform/git.js";
import type { ModelProvider } from "../../../platform/model.js";
import { evaluateDeterministic, type GuardAction, type GuardDecision, type PinnedPlan } from "../domain/index.js";
import { PlanPinService, classifyWithModel } from "./index.js";

export interface GuardEvaluation {
  decision: GuardDecision;
  plan: PinnedPlan | null;
}

export interface GuardEvaluationOptions {
  action: GuardAction;
  repo: string;
  deniedTools: readonly string[];
  planPath?: string;
  planRef?: string;
  provider?: ModelProvider;
  providerSetupError?: string;
  signal?: AbortSignal;
}

export class GuardEvaluator {
  private readonly planService: PlanPinService;

  constructor(
    git: GitRepository,
    files: FileStore,
  ) {
    this.planService = new PlanPinService(git, files);
  }

  async evaluate(options: GuardEvaluationOptions): Promise<GuardEvaluation> {
    if ((options.planPath === undefined) !== (options.planRef === undefined)) {
      throw new UsageError("Pass --plan and --plan-ref together so the approved revision is pinned");
    }
    const plan = options.planPath === undefined || options.planRef === undefined
      ? null
      : await this.planService.resolve(
          options.repo,
          options.planPath,
          options.planRef,
          options.signal,
        );

    const deterministic = evaluateDeterministic(options.action, {
      deniedTools: options.deniedTools,
    });
    if (deterministic !== null) return { decision: deterministic, plan };

    if (options.providerSetupError !== undefined) {
      return {
        decision: {
          verdict: "review",
          category: "policy",
          reason: `Guard model is unavailable: ${redactText(options.providerSetupError)}`,
          source: "model",
        },
        plan,
      };
    }

    if (options.provider === undefined) {
      return {
        decision: {
          verdict: "allow",
          category: "none",
          reason: "No deterministic policy matched; no model provider is configured",
          source: "none",
        },
        plan,
      };
    }

    const decision = await classifyWithModel({
      action: options.action,
      ...(plan === null ? {} : { plan }),
      provider: options.provider,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    return { decision, plan };
  }
}
