import { InputError } from "../../../kernel/errors.js";
import { AGENTS_END, AGENTS_START } from "./render.js";
import type { AgentsMode } from "./types.js";

export interface AgentsPlan {
  action: "create" | "update" | "append" | "skip";
  content: string;
  existing: boolean;
}

export function planAgentsWrite(
  mode: AgentsMode,
  existingText: string | undefined,
  block: string,
  force: boolean,
): AgentsPlan {
  if (mode === "none") return { action: "skip", content: "", existing: existingText !== undefined };
  const existing = existingText !== undefined;
  if (mode === "create") {
    if (existing && !force) {
      throw new InputError(
        "agents-exists",
        "AGENTS.md already exists and --agents-md create does not overwrite it without --force",
        "Use --agents-md append, --agents-md none, or pass --force.",
      );
    }
    return { action: existing ? "update" : "create", content: block, existing };
  }
  if (!existing) return { action: "create", content: block, existing: false };
  const hasStart = existingText.includes(AGENTS_START);
  const hasEnd = existingText.includes(AGENTS_END);
  if (hasStart && hasEnd) return { action: "skip", content: existingText, existing: true };
  if (hasStart !== hasEnd) {
    throw new InputError(
      "invalid-agents-markers",
      "AGENTS.md has only one wa create marker; refusing to append or overwrite",
      "Repair the marker pair or use --agents-md none.",
    );
  }
  const separator = existingText.endsWith("\n") ? "\n" : "\n\n";
  return { action: "append", content: `${separator}${block}`, existing: true };
}
