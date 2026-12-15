import { InputError } from "../../core/errors.js";
import type { ProcessRunner } from "../process/NodeProcessRunner.js";

export interface CommitSummary {
  sha: string;
  shortSha: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitRepository {
  root(cwd: string, signal?: AbortSignal): Promise<string>;
  currentRevision(repo: string, signal?: AbortSignal): Promise<string>;
  resolveRevision(repo: string, revision: string, signal?: AbortSignal): Promise<string>;
  defaultBase(repo: string, signal?: AbortSignal): Promise<string>;
  recentCommits(repo: string, limit: number, signal?: AbortSignal): Promise<CommitSummary[]>;
  status(repo: string, signal?: AbortSignal): Promise<string>;
  stagedPatch(repo: string, signal?: AbortSignal): Promise<string>;
  unstagedPatch(repo: string, signal?: AbortSignal): Promise<string>;
  untrackedPaths(repo: string, signal?: AbortSignal): Promise<string[]>;
  stagedPaths(repo: string, signal?: AbortSignal): Promise<string[]>;
  unstagedPaths(repo: string, signal?: AbortSignal): Promise<string[]>;
  branchPaths(repo: string, base: string, signal?: AbortSignal): Promise<string[]>;
  trackedPaths(repo: string, signal?: AbortSignal): Promise<string[]>;
  showFile(repo: string, revision: string, relativePath: string, signal?: AbortSignal): Promise<string>;
  isTracked(repo: string, relativePath: string, signal?: AbortSignal): Promise<boolean>;
}

export class GitCliRepository implements GitRepository {
  constructor(private readonly runner: ProcessRunner) {}

  private async git(
    repo: string,
    args: readonly string[],
    signal: AbortSignal | undefined,
    allowFailure = false,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    const result = await this.runner.run({
      command: "git",
      args: ["-C", repo, ...args],
      ...(signal === undefined ? {} : { signal }),
    });
    if (!allowFailure && result.exitCode !== 0) {
      throw new InputError(
        "git-failed",
        `git ${args.join(" ")} failed: ${result.stderr.trim() || `exit ${result.exitCode}`}`,
      );
    }
    return { code: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  }

  async root(cwd: string, signal?: AbortSignal): Promise<string> {
    const result = await this.runner.run({
      command: "git",
      args: ["-C", cwd, "rev-parse", "--show-toplevel"],
      ...(signal === undefined ? {} : { signal }),
    });
    if (result.exitCode !== 0) {
      throw new InputError("not-a-repository", `${cwd} is not inside a Git checkout`);
    }
    const root = result.stdout.trim();
    if (root === "") throw new InputError("not-a-repository", `${cwd} has no Git work tree`);
    return root;
  }

  async currentRevision(repo: string, signal?: AbortSignal): Promise<string> {
    return (await this.git(repo, ["rev-parse", "HEAD"], signal)).stdout.trim();
  }

  async resolveRevision(repo: string, revision: string, signal?: AbortSignal): Promise<string> {
    const result = await this.git(
      repo,
      ["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`],
      signal,
      true,
    );
    if (result.code !== 0) {
      throw new InputError("invalid-revision", `Unknown Git revision "${revision}"`);
    }
    return result.stdout.trim();
  }

  /** Tracked upstream merge base, or HEAD when the branch has no usable upstream. */
  async defaultBase(repo: string, signal?: AbortSignal): Promise<string> {
    const upstream = await this.git(
      repo,
      ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
      signal,
      true,
    );
    if (upstream.code !== 0) return this.currentRevision(repo, signal);
    const mergeBase = await this.git(
      repo,
      ["merge-base", "HEAD", upstream.stdout.trim()],
      signal,
      true,
    );
    if (mergeBase.code !== 0 || mergeBase.stdout.trim() === "") {
      return this.currentRevision(repo, signal);
    }
    return mergeBase.stdout.trim();
  }

  async recentCommits(repo: string, limit: number, signal?: AbortSignal): Promise<CommitSummary[]> {
    const result = await this.git(
      repo,
      ["log", `--max-count=${Math.max(1, limit)}`, "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s"],
      signal,
      true,
    );
    if (result.code !== 0) return [];
    return result.stdout
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => {
        const [sha = "", shortSha = "", author = "", date = "", ...subject] = line.split("\u001f");
        return { sha, shortSha, author, date, subject: subject.join("\u001f") };
      });
  }

  async status(repo: string, signal?: AbortSignal): Promise<string> {
    return (await this.git(repo, ["status", "--porcelain=v1", "-b", "--untracked-files=all"], signal))
      .stdout;
  }

  async stagedPatch(repo: string, signal?: AbortSignal): Promise<string> {
    return (await this.git(repo, ["diff", "--cached", "--no-color", "--no-ext-diff"], signal)).stdout;
  }

  async unstagedPatch(repo: string, signal?: AbortSignal): Promise<string> {
    return (await this.git(repo, ["diff", "--no-color", "--no-ext-diff"], signal)).stdout;
  }

  private async listPaths(
    repo: string,
    args: readonly string[],
    signal: AbortSignal | undefined,
    allowFailure = false,
  ): Promise<string[]> {
    const result = await this.git(repo, args, signal, allowFailure);
    if (result.code !== 0) return [];
    return result.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  }

  async untrackedPaths(repo: string, signal?: AbortSignal): Promise<string[]> {
    return this.listPaths(repo, ["ls-files", "--others", "--exclude-standard"], signal);
  }

  async stagedPaths(repo: string, signal?: AbortSignal): Promise<string[]> {
    return this.listPaths(repo, ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], signal);
  }

  async unstagedPaths(repo: string, signal?: AbortSignal): Promise<string[]> {
    return this.listPaths(repo, ["diff", "--name-only", "--diff-filter=ACMR"], signal);
  }

  async branchPaths(repo: string, base: string, signal?: AbortSignal): Promise<string[]> {
    return this.listPaths(repo, ["diff", "--name-only", "--diff-filter=ACMR", `${base}...HEAD`], signal);
  }

  async trackedPaths(repo: string, signal?: AbortSignal): Promise<string[]> {
    return this.listPaths(repo, ["ls-files"], signal);
  }

  async showFile(
    repo: string,
    revision: string,
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const result = await this.git(repo, ["show", `${revision}:${relativePath}`], signal, true);
    if (result.code !== 0) {
      throw new InputError(
        "missing-artifact",
        `File "${relativePath}" is not available at revision "${revision}"`,
      );
    }
    return result.stdout;
  }

  async isTracked(repo: string, relativePath: string, signal?: AbortSignal): Promise<boolean> {
    const result = await this.git(
      repo,
      ["ls-files", "--error-unmatch", "--", relativePath],
      signal,
      true,
    );
    return result.code === 0;
  }
}
