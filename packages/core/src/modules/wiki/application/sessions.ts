import type { Clock } from "../../../kernel/clock.js";
import type { FileStore } from "../../../kernel/files.js";
import { sha256Hex } from "../../../kernel/hash.js";
import { dirnamePath, joinPath } from "../../../kernel/paths.js";
import type { ModuleTree, WikiNode } from "../domain/types.js";

export const WIKI_INTERNAL_DIR = ".codewiki";
export const WIKI_SESSIONS_DIR = "sessions";
export const WORKSPACE_SOURCES_DIR = "sources";
export const WORKSPACE_FILES = Object.freeze({
  componentIndex: "component_index.json",
  leafNodes: "leaf_nodes.json",
  languages: "languages.json",
  summary: "summary.json",
  changes: "changes.json",
  moduleTreeValidation: "module_tree_validation.json",
  processingOrder: "processing_order.json",
});

export function isWikiWorkspacePath(path: string): boolean {
  return path === WIKI_INTERNAL_DIR || path.startsWith(`${WIKI_INTERNAL_DIR}/`);
}

export interface WikiSessionState {
  session_id: string;
  repo_path: string;
  output_dir: string;
  workspace_dir: string;
  components: Record<string, WikiNode>;
  leaf_nodes: string[];
  module_tree: ModuleTree;
  registry: { file_history: Record<string, string[]> };
  analyzed_commit: string | null;
  docs_written: number;
  created_at: number;
  last_accessed: number;
}

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 10;

export class WikiSessionStore {
  private readonly sessions = new Map<string, WikiSessionState>();
  constructor(
    private readonly files: FileStore,
    private readonly clock: Clock,
    private readonly random = () => sha256Hex(`${this.clock.nowMs()}:${Math.random()}`).slice(0, 12),
  ) {}

  private async cleanupWorkspace(workspace: string): Promise<void> {
    try {
      await this.files.remove(workspace, { recursive: true, force: true });
    } catch {
      // cleanup is best effort
    }
  }

  private async purgeExpired(): Promise<void> {
    const now = this.clock.nowMs();
    for (const [id, session] of [...this.sessions.entries()]) {
      if (now - session.last_accessed > SESSION_TTL_MS) {
        this.sessions.delete(id);
        await this.cleanupWorkspace(session.workspace_dir);
      }
    }
  }

  async create(init: Omit<WikiSessionState, "session_id" | "created_at" | "last_accessed" | "docs_written" | "registry"> & { registry?: WikiSessionState["registry"] }): Promise<WikiSessionState> {
    await this.purgeExpired();
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.last_accessed - b.last_accessed || a.session_id.localeCompare(b.session_id))[0];
      if (!oldest) break;
      this.sessions.delete(oldest.session_id);
      await this.cleanupWorkspace(oldest.workspace_dir);
    }
    let id = this.random();
    while (this.sessions.has(id)) id = this.random();
    const now = this.clock.nowMs();
    const session: WikiSessionState = {
      ...init,
      session_id: id,
      registry: init.registry ?? { file_history: {} },
      docs_written: 0,
      created_at: now,
      last_accessed: now,
    };
    this.sessions.set(id, session);
    return session;
  }

  get(sessionId: string): WikiSessionState | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (this.clock.nowMs() - session.last_accessed > SESSION_TTL_MS) {
      this.sessions.delete(sessionId);
      void this.cleanupWorkspace(session.workspace_dir);
      return null;
    }
    session.last_accessed = this.clock.nowMs();
    return session;
  }

  remove(sessionId: string): WikiSessionState | null {
    const session = this.sessions.get(sessionId) ?? null;
    if (session) this.sessions.delete(sessionId);
    return session;
  }

  values(): WikiSessionState[] {
    return [...this.sessions.values()];
  }

  async close(sessionId: string): Promise<boolean> {
    const session = this.remove(sessionId);
    if (!session) return false;
    await this.cleanupWorkspace(session.workspace_dir);
    return true;
  }
}

export class SessionWorkspace {
  readonly root: string;
  readonly sourcesDir: string;
  constructor(
    private readonly files: FileStore,
    repoPath: string,
    sessionId: string,
  ) {
    this.root = joinPath(repoPath, WIKI_INTERNAL_DIR, WIKI_SESSIONS_DIR, sessionId);
    this.sourcesDir = joinPath(this.root, WORKSPACE_SOURCES_DIR);
  }

  async init(): Promise<void> {
    await this.files.mkdir(this.sourcesDir, true);
  }

  async writeJson(name: string, value: unknown): Promise<string> {
    const path = joinPath(this.root, name);
    await this.files.writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
    return path;
  }

  async readJson<T>(name: string): Promise<T | null> {
    const path = joinPath(this.root, name);
    if (!(await this.files.isFile(path))) return null;
    try {
      return JSON.parse(await this.files.readText(path)) as T;
    } catch {
      return null;
    }
  }

  safeFilename(componentId: string): string {
    const sanitized = componentId.replace(/[^\w.-]/g, "__").slice(0, 180);
    return `${sanitized}_${sha256Hex(componentId).slice(0, 8)}.src`;
  }

  async writeComponentSource(componentId: string, source: string, language: string): Promise<{ filename: string; path: string }> {
    const filename = this.safeFilename(componentId);
    const path = joinPath(this.sourcesDir, filename);
    await this.files.writeTextAtomic(path, `// Component: ${componentId}\n// Language: ${language}\n${source}\n`);
    return { filename, path };
  }

  async cleanup(): Promise<void> {
    try {
      await this.files.remove(this.root, { recursive: true, force: true });
      const sessionsDir = dirnamePath(this.root);
      const baseDir = dirnamePath(sessionsDir);
      if (await this.files.exists(sessionsDir)) {
        if ((await this.files.readdir(sessionsDir)).length === 0) {
          await this.files.rmdir(sessionsDir);
          if (await this.files.exists(baseDir) && (await this.files.readdir(baseDir)).length === 0) await this.files.rmdir(baseDir);
        }
      }
    } catch {
      // cleanup is best effort
    }
  }
}
