export type CodexSandbox = "read-only" | "workspace-write";

export interface CliCommandSpec {
  command: string;
  args: string[];
}

export function codexExecCommand(model: string | undefined, sandbox: CodexSandbox, prompt: string): CliCommandSpec {
  const args = ["exec", "--sandbox", sandbox];
  if (model !== undefined && model !== "codex-default") args.push("--model", model);
  args.push(prompt);
  return { command: "codex", args };
}

export function claudePrintCommand(
  model: string | undefined,
  permissionMode: "plan" | "acceptEdits",
  prompt: string,
  isolated = false,
): CliCommandSpec {
  const args = ["-p", "--output-format", "text", "--permission-mode", permissionMode];
  if (isolated) {
    args.push("--setting-sources", "", "--strict-mcp-config", "--disallowedTools", CLAUDE_BUILTIN_TOOL_DENYLIST);
  }
  if (model !== undefined && model !== "claude-default") args.push("--model", model);
  args.push(prompt);
  return { command: "claude", args };
}

/**
 * Claude Code 2.0.28 compatible built-in tool names. --disallowedTools uses
 * bare names so the tools are removed from the model's context; --allowedTools
 * alone is only an auto-approval list and is never treated as a restriction.
 */
export const CLAUDE_BUILTIN_TOOLS = [
  "Agent",
  "Artifact",
  "AskUserQuestion",
  "Bash",
  "BashOutput",
  "CronCreate",
  "CronDelete",
  "CronList",
  "Edit",
  "EndConversation",
  "EnterPlanMode",
  "EnterWorktree",
  "ExitPlanMode",
  "ExitWorktree",
  "Glob",
  "Grep",
  "KillBash",
  "KillShell",
  "LS",
  "LSP",
  "ListAgents",
  "ListMcpResourcesTool",
  "ListPlugins",
  "ListSkills",
  "McpEvents",
  "Monitor",
  "MultiEdit",
  "NotebookEdit",
  "NotebookRead",
  "PowerShell",
  "PushNotification",
  "REPL",
  "Read",
  "ReadMcpResourceTool",
  "RemoteTrigger",
  "ReportFindings",
  "ScheduleWakeup",
  "SearchPlugins",
  "SearchSkills",
  "SendFeedback",
  "SendMessage",
  "SendUserFile",
  "ShareOnboardingGuide",
  "Skill",
  "SlashCommand",
  "SubagentHandback",
  "SuggestPluginInstall",
  "SuggestSkills",
  "Task",
  "TaskCreate",
  "TaskGet",
  "TaskList",
  "TaskOutput",
  "TaskStop",
  "TaskUpdate",
  "TodoRead",
  "TodoWrite",
  "ToolSearch",
  "WaitForMcpServers",
  "WebFetch",
  "WebSearch",
  "Workflow",
  "Write",
] as const;

export const CLAUDE_BUILTIN_TOOL_DENYLIST = CLAUDE_BUILTIN_TOOLS.join(",");
