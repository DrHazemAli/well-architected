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
