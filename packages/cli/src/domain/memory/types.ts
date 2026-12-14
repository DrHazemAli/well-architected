export const MEMORY_KINDS = [
  "decision",
  "evidence",
  "verification",
  "note",
  "context",
  "source",
] as const;

export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface MemoryRecord {
  id: string;
  repoRoot: string;
  kind: MemoryKind;
  title: string;
  body: string;
  source: string | null;
  revision: string | null;
  createdAt: string;
}

export interface MemorySearchHit {
  record: MemoryRecord;
  score: number;
  excerpt: string;
}

export interface AddMemoryInput {
  id: string;
  kind: MemoryKind;
  title: string;
  body: string;
  source?: string;
  revision?: string;
}

export interface MemoryRepository {
  init(): Promise<void>;
  add(input: AddMemoryInput): Promise<MemoryRecord>;
  search(query: string, limit: number, kind?: MemoryKind): Promise<MemorySearchHit[]>;
  recent(limit: number): Promise<MemorySearchHit[]>;
  get(id: string): Promise<MemoryRecord | null>;
  forget(id: string): Promise<boolean>;
  close(): Promise<void>;
}

export function isMemoryKind(value: string): value is MemoryKind {
  return (MEMORY_KINDS as readonly string[]).includes(value);
}
