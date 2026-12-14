export interface ModelRequest {
  prompt: string;
  system?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface ModelResponse {
  text: string;
  model: string;
  provider: string;
}

export interface ModelProvider {
  readonly id: string;
  readonly model: string;
  complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse>;
}

export interface ModelSelection {
  provider: string;
  model?: string;
  apiBase?: string;
  keyEnv?: string;
}

export interface BackendDescriptor {
  id: string;
  kind: "model" | "agent" | "offline";
  label: string;
  credentialEnv: string | null;
  defaultModel: string | null;
  available: boolean;
  detail: string;
}
