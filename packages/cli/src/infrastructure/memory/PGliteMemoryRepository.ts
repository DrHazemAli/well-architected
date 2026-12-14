import type { PGlite } from "@electric-sql/pglite";

import { collapseWhitespace, excerpt, tokenize } from "../../core/text.js";
import type {
  AddMemoryInput,
  MemoryRecord,
  MemoryRepository,
  MemorySearchHit,
} from "../../domain/memory/types.js";

interface RecordRow {
  id: string;
  repo_root: string;
  kind: string;
  title: string;
  body: string;
  source: string | null;
  revision: string | null;
  created_at: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_records (
  id text PRIMARY KEY,
  repo_root text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  source text,
  revision text,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_records_repo_created
  ON memory_records (repo_root, created_at DESC);
`;

export class PGliteMemoryRepository implements MemoryRepository {
  private readonly db: PGlite;

  private constructor(
    db: PGlite,
    private readonly repoRoot: string,
  ) {
    this.db = db;
  }

  static async open(dataDir: string, repoRoot: string): Promise<PGliteMemoryRepository> {
    const { PGlite } = await import("@electric-sql/pglite");
    const db = new PGlite(dataDir);
    await db.waitReady;
    await db.exec(SCHEMA);
    return new PGliteMemoryRepository(db, repoRoot);
  }

  async init(): Promise<void> {
    // Opening the database already creates the schema.
  }

  async add(input: AddMemoryInput): Promise<MemoryRecord> {
    const createdAt = new Date().toISOString();
    const row: RecordRow = {
      id: input.id,
      repo_root: this.repoRoot,
      kind: input.kind,
      title: input.title,
      body: input.body,
      source: input.source ?? null,
      revision: input.revision ?? null,
      created_at: createdAt,
    };
    await this.db.query(
      `INSERT INTO memory_records
        (id, repo_root, kind, title, body, source, revision, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        row.id,
        row.repo_root,
        row.kind,
        row.title,
        row.body,
        row.source,
        row.revision,
        row.created_at,
      ],
    );
    return toRecord(row);
  }

  async search(query: string, limit: number, kind?: string): Promise<MemorySearchHit[]> {
    const rows = await this.db.query<RecordRow>(
      kind === undefined
        ? `SELECT * FROM memory_records WHERE repo_root = $1
           ORDER BY created_at DESC LIMIT 500`
        : `SELECT * FROM memory_records WHERE repo_root = $1 AND kind = $2
           ORDER BY created_at DESC LIMIT 500`,
      kind === undefined ? [this.repoRoot] : [this.repoRoot, kind],
    );
    const records = rows.rows.map(toRecord);
    const queryTokens = new Set(tokenize(query));
    if (queryTokens.size === 0) {
      return records.slice(0, clampLimit(limit)).map((record) => ({
        record,
        score: 1,
        excerpt: excerpt(record.body, 240),
      }));
    }

    const hits: MemorySearchHit[] = [];
    for (const record of records) {
      const titleTokens = new Set(tokenize(record.title));
      const bodyTokens = new Set(tokenize(record.body));
      const sourceTokens = new Set(tokenize(record.source ?? ""));
      const kindTokens = new Set(tokenize(record.kind));
      let score = 0;
      const matched: string[] = [];
      for (const token of queryTokens) {
        if (titleTokens.has(token)) {
          score += 4;
          matched.push(token);
        } else if (bodyTokens.has(token)) {
          score += 2;
          matched.push(token);
        } else if (sourceTokens.has(token) || kindTokens.has(token)) {
          score += 1;
          matched.push(token);
        }
      }
      if (matched.length === 0) continue;
      const phrase = query.trim().toLowerCase();
      if (phrase.length > 2 && `${record.title} ${record.body}`.toLowerCase().includes(phrase)) {
        score += 3;
      }
      hits.push({
        record,
        score,
        excerpt: bestExcerpt(record, matched),
      });
    }

    return hits
      .sort((left, right) =>
        right.score - left.score || right.record.createdAt.localeCompare(left.record.createdAt))
      .slice(0, clampLimit(limit));
  }

  async recent(limit: number): Promise<MemorySearchHit[]> {
    const rows = await this.db.query<RecordRow>(
      `SELECT * FROM memory_records WHERE repo_root = $1
       ORDER BY created_at DESC LIMIT $2`,
      [this.repoRoot, clampLimit(limit)],
    );
    return rows.rows.map((row) => ({
      record: toRecord(row),
      score: 1,
      excerpt: excerpt(row.body, 240),
    }));
  }

  async get(id: string): Promise<MemoryRecord | null> {
    const rows = await this.db.query<RecordRow>(
      `SELECT * FROM memory_records WHERE repo_root = $1 AND id = $2 LIMIT 1`,
      [this.repoRoot, id],
    );
    const row = rows.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async forget(id: string): Promise<boolean> {
    const result = await this.db.query(
      `DELETE FROM memory_records WHERE repo_root = $1 AND id = $2`,
      [this.repoRoot, id],
    );
    return (result.affectedRows ?? 0) > 0;
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 10;
  return Math.min(50, Math.max(1, Math.floor(limit)));
}

function toRecord(row: RecordRow): MemoryRecord {
  return {
    id: row.id,
    repoRoot: row.repo_root,
    kind: row.kind as MemoryRecord["kind"],
    title: row.title,
    body: row.body,
    source: row.source,
    revision: row.revision,
    createdAt: row.created_at,
  };
}

function bestExcerpt(record: MemoryRecord, tokens: readonly string[]): string {
  const body = collapseWhitespace(record.body);
  const lowered = body.toLowerCase();
  let index = -1;
  for (const token of tokens) {
    index = lowered.indexOf(token);
    if (index >= 0) break;
  }
  if (index < 0) return excerpt(body, 240);
  const start = Math.max(0, index - 80);
  return `${start > 0 ? "…" : ""}${body.slice(start, start + 240).trim()}${start + 240 < body.length ? "…" : ""}`;
}
