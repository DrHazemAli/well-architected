import type { Environment } from "../../core/environment.js";
import type { ModelSelection } from "../model.js";
import type { ConfigService } from "./ConfigService.js";
import {
  parseModelSettings,
  parsePricingTable,
  resolveModelSelection,
  type ModelOverrides,
  type ModelSettings,
  type PricingTable,
} from "../modelConfig.js";

export class ModelConfigService {
  constructor(private readonly config: ConfigService) {}

  async settings(cwd?: string): Promise<ModelSettings | undefined> {
    const loaded = await this.config.load(cwd);
    return loaded.sections.models as ModelSettings | undefined;
  }

  async resolve(overrides: ModelOverrides | undefined, env: Environment, cwd?: string): Promise<ModelSelection | undefined> {
    return resolveModelSelection(overrides, await this.settings(cwd), env, cwd);
  }

  async pricing(cwd?: string): Promise<PricingTable> {
    const loaded = await this.config.load(cwd);
    return (loaded.sections.pricing as PricingTable | undefined) ?? {};
  }
}

export function modelConfigSections() {
  return new Map([
    ["models", { key: "models", parse: parseModelSettings }],
    ["pricing", { key: "pricing", parse: parsePricingTable }],
  ]);
}
