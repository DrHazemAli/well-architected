import type { GuardConfig, GuardState } from "./types.js";

export interface HookPayload {
  hook_event_name?: string;
  session_id?: string;
  prompt_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  last_assistant_message?: string;
  stop_hook_active?: boolean;
  transcript_path?: string;
}

export function defaultGuardState(): GuardState {
  return { turns: 0, batches: 0, blocks: 0, prompt_blocks: {} };
}

export function parseGuardState(value: unknown): GuardState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return defaultGuardState();
  const raw = value as Record<string, unknown>;
  const promptBlocks: Record<string, number> = {};
  if (typeof raw.prompt_blocks === "object" && raw.prompt_blocks !== null) {
    for (const [key, count] of Object.entries(raw.prompt_blocks as Record<string, unknown>)) {
      if (typeof count === "number" && Number.isFinite(count) && count >= 0) promptBlocks[key] = Math.floor(count);
    }
  }
  return {
    turns: typeof raw.turns === "number" && raw.turns >= 0 ? Math.floor(raw.turns) : 0,
    batches: typeof raw.batches === "number" && raw.batches >= 0 ? Math.floor(raw.batches) : 0,
    blocks: typeof raw.blocks === "number" && raw.blocks >= 0 ? Math.floor(raw.blocks) : 0,
    prompt_blocks: promptBlocks,
    ...(typeof raw.last_prompt_id === "string" ? { last_prompt_id: raw.last_prompt_id } : {}),
  };
}

export function advanceState(state: GuardState, event: string, promptId: string | undefined): GuardState {
  return {
    ...state,
    turns: event === "Stop" || event === "SubagentStop" ? state.turns + 1 : state.turns,
    batches: event === "PostToolBatch" ? state.batches + 1 : state.batches,
    ...(promptId === undefined ? {} : { last_prompt_id: promptId }),
  };
}

export function blockCountForPrompt(state: GuardState, promptId: string | undefined): number {
  if (promptId === undefined) return state.blocks;
  return state.prompt_blocks[promptId] ?? 0;
}

export function recordBlock(state: GuardState, promptId: string | undefined): GuardState {
  const promptBlocks = { ...state.prompt_blocks };
  if (promptId !== undefined) promptBlocks[promptId] = (promptBlocks[promptId] ?? 0) + 1;
  return { ...state, blocks: state.blocks + 1, prompt_blocks: promptBlocks };
}

export function shouldRunJudge(config: GuardConfig, event: string, state: GuardState, hasSignals: boolean): boolean {
  if (!config.semantic_judge.enabled) return false;
  if (event === "PostToolBatch") {
    const cadence = config.semantic_judge.post_tool_batch;
    if (cadence === "off") return false;
    if (cadence === "on_signal") return hasSignals;
    return state.batches % config.semantic_judge.every_n_batches === 0;
  }
  if (event === "Stop" || event === "SubagentStop") {
    const cadence = config.semantic_judge.stop;
    if (cadence === "off") return false;
    if (cadence === "on_signal") return hasSignals;
    if (cadence === "every_turn") return true;
    return state.turns % config.semantic_judge.every_n_turns === 0;
  }
  return false;
}
