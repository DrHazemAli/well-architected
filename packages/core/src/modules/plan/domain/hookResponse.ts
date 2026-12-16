import { truncateBytes } from "../../../kernel/text.js";

export type HookAction = "none" | "context" | "warn" | "deny" | "ask" | "block";

export interface HookOutcome {
  action: HookAction;
  reason?: string;
  context?: string;
}

export interface RenderedHookOutput {
  json?: unknown;
  text?: string;
  exitCode: 0;
}

function bounded(text: string | undefined): string {
  return truncateBytes(text ?? "", 9000).text;
}

export function renderHookOutput(event: string, outcome: HookOutcome): RenderedHookOutput {
  if (outcome.action === "none") return { exitCode: 0 };
  const message = bounded(outcome.reason ?? outcome.context ?? "");
  if (event === "PreToolUse") {
    if (outcome.action === "deny" || outcome.action === "ask") {
      return {
        json: {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: outcome.action,
            permissionDecisionReason: message,
          },
        },
        exitCode: 0,
      };
    }
    return {
      json: {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          additionalContext: message,
        },
      },
      exitCode: 0,
    };
  }
  if (event === "Stop" || event === "SubagentStop") {
    if (outcome.action === "block") {
      return { json: { decision: "block", reason: message }, exitCode: 0 };
    }
    return {
      json: {
        hookSpecificOutput: {
          hookEventName: event,
          additionalContext: message,
        },
      },
      exitCode: 0,
    };
  }
  if (event === "PostToolBatch" || event === "PostToolUse") {
    if (outcome.action === "block") {
      return { json: { decision: "block", reason: message }, exitCode: 0 };
    }
    return {
      json: {
        hookSpecificOutput: {
          hookEventName: event,
          additionalContext: message,
        },
      },
      exitCode: 0,
    };
  }
  if (event === "TaskCompleted") {
    if (outcome.action === "block") {
      return { json: { decision: "block", reason: message }, exitCode: 0 };
    }
    return { json: { systemMessage: message }, exitCode: 0 };
  }
  if (event === "PreCompact") {
    if (outcome.action === "block") {
      return { json: { decision: "block", reason: message }, exitCode: 0 };
    }
    return { text: message, exitCode: 0 };
  }
  if (event === "SessionStart" || event === "SubagentStart" || event === "UserPromptSubmit") {
    return {
      json: {
        hookSpecificOutput: {
          hookEventName: event,
          additionalContext: message,
        },
      },
      exitCode: 0,
    };
  }
  return { json: { systemMessage: message }, exitCode: 0 };
}
