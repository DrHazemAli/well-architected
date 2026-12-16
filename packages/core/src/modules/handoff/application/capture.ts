import type { Clock } from "../../../kernel/clock.js";
import { redactText, truncateBytes, utf8ByteLength } from "../../../kernel/text.js";
import type { GitRepository } from "../../../platform/git.js";
import type {
  HandoffCapture,
  HandoffCaptureOptions,
  PatchCapture,
} from "../domain/index.js";

export class HandoffCapturer {
  constructor(
    private readonly git: GitRepository,
    private readonly clock: Clock,
  ) {}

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
      generatedAt: this.clock.now().toISOString(),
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
    bytes: utf8ByteLength(truncated.text),
    truncated: truncated.truncated,
  };
}

