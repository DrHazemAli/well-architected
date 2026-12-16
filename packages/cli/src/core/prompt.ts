/** Minimal prompt contract so commands never own a readline interface. */
export interface PromptPort {
  /** Returns the answer, or null when the prompt was closed, EOF'd or cancelled. */
  ask(question: string): Promise<string | null>;
}

export interface PromptFactory {
  create(signal?: AbortSignal): PromptPort;
}
