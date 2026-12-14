import type { CommitSummary, GitRepository } from "../../infrastructure/git/GitCliRepository.js";
import { redactText, truncateBytes } from "../../core/text.js";

export interface PatchCapture {
  text: string;
  bytes: number;
  truncated: boolean;
}

export interface HandoffCapture {
  generatedAt: string;
  repoRoot: string;
  revision: string;
  base: string;
  commits: CommitSummary[];
  status: string;
  staged: PatchCapture;
  unstaged: PatchCapture;
  untracked: string[];
}

export interface HandoffCaptureOptions {
  repo: string;
  base?: string;
  maxPatchBytes?: number;
  signal?: AbortSignal;
}

export class HandoffCapturer {
  constructor(private readonly git: GitRepository) {}

  async capture(options: HandoffCaptureOptions): Promise<HandoffCapture> {
    const repo = await this.git.root(options.repo, options.signal);
    const revision = await this.git.currentRevision(repo, options.signal);
    const base = options.base === undefined
      ? await this.git.defaultBase(repo, options.signal)
      : await this.git.resolveRevision(repo, options.base, options.signal);

    const [commits, status, staged, unstaged, untracked] = await Promise.all([
      this.git.recentCommits(repo, 10, options.signal),
      this.git.status(repo, options.signal),
      this.git.stagedPatch(repo, options.signal),
      this.git.unstagedPatch(repo, options.signal),
      this.git.untrackedPaths(repo, options.signal),
    ]);

    const maxBytes = options.maxPatchBytes ?? 32 * 1024;
    return {
      generatedAt: new Date().toISOString(),
      repoRoot: repo,
      revision,
      base,
      commits,
      status,
      staged: capturePatch(staged, maxBytes),
      unstaged: capturePatch(unstaged, maxBytes),
      untracked,
    };
  }
}

function capturePatch(raw: string, maxBytes: number): PatchCapture {
  const redacted = redactText(raw);
  const truncated = truncateBytes(redacted, maxBytes);
  return {
    text: truncated.text,
    bytes: Buffer.byteLength(truncated.text, "utf8"),
    truncated: truncated.truncated,
  };
}

export interface HandoffSummaryInput {
  capture: HandoffCapture;
  notes: string;
  backend: string;
  model: string | null;
}

export const HANDOFF_SUMMARY_SYSTEM = [
  "You prepare a concise engineering handoff for another coding agent.",
  "Use only the supplied repository evidence. Do not invent files, commits, or test results.",
  "Return Markdown with these sections: Summary, Decisions, Risks, Verification, Next steps.",
  "Mark anything unverified. Keep it under 500 words.",
].join(" ");

export function buildSummaryPrompt(input: HandoffSummaryInput): string {
  const { capture } = input;
  const section = (label: string, value: string): string => `## ${label}\n${value || "(none)"}`;
  const commitLines = capture.commits.length === 0
    ? "(none)"
    : capture.commits.map((commit) => `- ${commit.shortSha} ${commit.subject} (${commit.author})`).join("\n");

  const body = [
    "# Handoff evidence",
    section("Repository", capture.repoRoot),
    section("Revision", capture.revision),
    section("Base", capture.base),
    section("Operator notes", redactText(input.notes)),
    section("Git status", capture.status),
    section("Recent commits", commitLines),
    section("Staged patch", capture.staged.text),
    section("Unstaged patch", capture.unstaged.text),
    section("Untracked paths", capture.untracked.length === 0 ? "(none)" : capture.untracked.join("\n")),
  ].join("\n\n");

  return truncateBytes(body, 160 * 1024).text;
}

export interface HandoffReportInput {
  capture: HandoffCapture;
  notes: string;
  summary: string | null;
  backend: string;
  model: string | null;
  error?: string;
}

export function renderHandoffMarkdown(input: HandoffReportInput): string {
  const { capture } = input;
  const lines: string[] = [];
  lines.push("# Handoff", "");
  lines.push(`- Generated: ${capture.generatedAt}`);
  lines.push(`- Repository: \`${capture.repoRoot}\``);
  lines.push(`- Revision: \`${capture.revision}\``);
  lines.push(`- Base: \`${capture.base}\``);
  lines.push(`- Backend: \`${input.backend}\``);
  if (input.model !== null) lines.push(`- Model: \`${input.model}\``);
  if (input.error !== undefined) lines.push(`- Summary error: ${input.error}`);
  lines.push("");

  lines.push("## Summary", "");
  lines.push(input.summary?.trim() || "_No model summary. This is the offline report._", "");

  lines.push("## Operator notes", "");
  lines.push(redactText(input.notes).trim() || "_No notes._", "");

  lines.push("## Recent commits", "");
  if (capture.commits.length === 0) {
    lines.push("_No commits._");
  } else {
    for (const commit of capture.commits) {
      lines.push(`- \`${commit.shortSha}\` ${commit.subject} — ${commit.author}, ${commit.date}`);
    }
  }
  lines.push("");

  lines.push("## Working tree", "");
  lines.push("```text");
  lines.push(redactText(capture.status).trimEnd() || "(clean)");
  lines.push("```", "");

  lines.push("## Staged changes", "");
  lines.push("```diff");
  lines.push(capture.staged.text.trimEnd() || "(none)");
  if (capture.staged.truncated) lines.push("... patch truncated at 32 KB ...");
  lines.push("```", "");

  lines.push("## Unstaged changes", "");
  lines.push("```diff");
  lines.push(capture.unstaged.text.trimEnd() || "(none)");
  if (capture.unstaged.truncated) lines.push("... patch truncated at 32 KB ...");
  lines.push("```", "");

  lines.push("## Untracked paths", "");
  if (capture.untracked.length === 0) {
    lines.push("_No untracked paths._");
  } else {
    for (const path of capture.untracked) lines.push(`- \`${path}\``);
  }
  lines.push("");

  lines.push("## Evidence", "");
  lines.push(`- Git revision: \`${capture.revision}\``);
  lines.push(`- Captured patches: staged ${capture.staged.bytes} bytes, unstaged ${capture.unstaged.bytes} bytes.`);
  lines.push("- Verify the working tree and tests before relying on this report.");
  lines.push("");

  return lines.join("\n");
}
