import { join } from "node:path";

import { redactText, relativeSlug } from "../../core/text.js";
import type { FileStore } from "../../core/files.js";
import type { GuardAuditLog } from "../../domain/guardrails/auditLog.js";
import type { GuardAuditRecord } from "../../domain/guardrails/index.js";

export class JsonlAuditLog implements GuardAuditLog {
  constructor(
    private readonly files: FileStore,
    private readonly path: string,
  ) {}

  async append(record: GuardAuditRecord): Promise<void> {
    await this.files.appendText(this.path, `${JSON.stringify(record)}\n`);
  }
}

export interface RecoveryCheckpoint {
  directory: string;
  handoffPath: string;
  metaPath: string;
}

export class RecoveryStore {
  constructor(
    private readonly files: FileStore,
    readonly rootDir: string,
  ) {}

  sessionDirectory(label: string, session: string): string {
    return join(this.rootDir, relativeSlug(label) || "recovery", relativeSlug(session) || "unknown-session");
  }

  async createDirectory(label: string, session?: string): Promise<string> {
    const safeLabel = relativeSlug(label) || "recovery";
    const safeSession = session === undefined ? "" : relativeSlug(session);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const suffix = Math.random().toString(16).slice(2, 8);
    const directory = join(
      this.rootDir,
      safeLabel,
      ...(safeSession === "" ? [] : [safeSession]),
      `${stamp}-${suffix}`,
    );
    await this.files.mkdir(directory, true);
    return directory;
  }

  async writeCheckpoint(
    directory: string,
    markdown: string,
    meta: Record<string, unknown>,
  ): Promise<RecoveryCheckpoint> {
    const handoffPath = join(directory, "HANDOFF.md");
    const metaPath = join(directory, "meta.json");
    await this.files.writeText(handoffPath, markdown);
    await this.files.writeText(
      metaPath,
      `${JSON.stringify({ ...meta, handoff: handoffPath }, null, 2)}\n`,
    );
    return { directory, handoffPath, metaPath };
  }

  async writeResult(directory: string, result: Record<string, unknown>): Promise<string> {
    const path = join(directory, "result.json");
    await this.files.writeText(
      path,
      `${JSON.stringify(
        { ...result, stderr: typeof result.stderr === "string" ? redactText(result.stderr) : result.stderr },
        null,
        2,
      )}\n`,
    );
    return path;
  }

  /** Returns true only for the process that created the marker. */
  async claim(markerPath: string, content: Record<string, unknown>): Promise<boolean> {
    try {
      await this.files.createExclusive(
        markerPath,
        `${JSON.stringify({ ...content, created_at: new Date().toISOString() }, null, 2)}\n`,
      );
      return true;
    } catch (error) {
      if (error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "EEXIST") {
        return false;
      }
      throw error;
    }
  }

  markerPath(sessionDir: string, marker: string): string {
    return join(sessionDir, `${relativeSlug(marker) || "marker"}.json`);
  }
}
