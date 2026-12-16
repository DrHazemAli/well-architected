import type {
  DelegatedAgentModel,
  DelegatedAgentRequest,
  DelegatedAgentResult,
  ModelProvider,
  ModelProviderRegistry,
  ModelRequest,
  ModelResponse,
  ModelSelection,
  ModelTurnRequest,
  ModelTurnResponse,
  ToolCallingModel,
  ModelCapabilityProfile,
  ModelExecutionMode,
  BackendDescriptor,
} from "../model.js";
import type { UsageAccountingService } from "./accounting.js";

type UsageBearingResult = { provider: string; model: string; usage?: ModelResponse["usage"] };

export interface UsageAccountingErrorContext {
  provider: string;
  model: string;
}

export interface UsageAccountingProviderRegistryOptions {
  /**
   * Policy for accounting failures after a provider call succeeded. When set,
   * the successful result is returned and the hook reports the failure; when
   * omitted, accounting errors propagate to the caller.
   */
  onAccountingError?: (error: unknown, context: UsageAccountingErrorContext) => void;
}

function isToolCallingModel(provider: ModelProvider): provider is ToolCallingModel {
  return typeof (provider as Partial<ToolCallingModel>).turn === "function";
}

function isDelegatedAgentModel(provider: ModelProvider): provider is DelegatedAgentModel {
  return typeof (provider as Partial<DelegatedAgentModel>).runAgent === "function";
}

export class UsageAccountingProviderRegistry implements ModelProviderRegistry {
  constructor(
    private readonly inner: ModelProviderRegistry,
    private readonly accounting: UsageAccountingService,
    private readonly cwd: () => string,
    private readonly options: UsageAccountingProviderRegistryOptions = {},
  ) {}

  create(selection: ModelSelection): ModelProvider {
    const provider = this.inner.create(selection);
    const projectRoot = selection.projectRoot ?? this.cwd();
    const record = async (result: UsageBearingResult): Promise<void> => {
      if (result.usage === undefined) return;
      const providerId = result.provider || provider.id;
      const model = result.model || provider.model;
      try {
        await this.accounting.record(providerId, model, result.usage, projectRoot);
      } catch (error) {
        if (this.options.onAccountingError === undefined) throw error;
        this.options.onAccountingError(error, { provider: providerId, model });
      }
    };
    const wrapped: ModelProvider & { turn?: ToolCallingModel["turn"]; runAgent?: DelegatedAgentModel["runAgent"] } = {
      id: provider.id,
      model: provider.model,
      complete: async (request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> => {
        const response = await provider.complete(request, signal);
        await record(response);
        return response;
      },
    };
    if (isToolCallingModel(provider)) {
      const turn = provider.turn.bind(provider);
      wrapped.turn = async (request: ModelTurnRequest, signal?: AbortSignal): Promise<ModelTurnResponse> => {
        const response = await turn(request, signal);
        await record(response);
        return response;
      };
    }
    if (isDelegatedAgentModel(provider)) {
      const runAgent = provider.runAgent.bind(provider);
      wrapped.runAgent = async (request: DelegatedAgentRequest, signal?: AbortSignal): Promise<DelegatedAgentResult> => {
        const response = await runAgent(request, signal);
        await record(response);
        return response;
      };
    }
    return wrapped;
  }

  catalog(): BackendDescriptor[] {
    return this.inner.catalog();
  }

  resolveCapabilities(selection: ModelSelection, mode: ModelExecutionMode): Promise<ModelCapabilityProfile> {
    return this.inner.resolveCapabilities(selection, mode);
  }
}

export type { UsageAccountingService };
