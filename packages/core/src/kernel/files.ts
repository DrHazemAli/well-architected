export interface DirectoryEntry {
  name: string;
  isFile(): boolean;
  isDirectory(): boolean;
}

/** Narrow filesystem port. Commands never reach for `node:fs` directly. */
export interface FileStore {
  readText(path: string): Promise<string>;
  readBytes?(path: string): Promise<Uint8Array>;
  writeBytes?(path: string, content: Uint8Array): Promise<void>;
  writeText(path: string, content: string): Promise<void>;
  writeTextAtomic(path: string, content: string): Promise<void>;
  appendText(path: string, content: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  isFile(path: string): Promise<boolean>;
  mkdir(path: string, recursive?: boolean): Promise<void>;
  /** Remove an empty directory. Fails when the directory contains entries. */
  rmdir(path: string): Promise<void>;
  remove(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  readdir(path: string): Promise<DirectoryEntry[]>;
  stat(path: string): Promise<{ isFile: boolean; isDirectory: boolean; size: number; mtimeMs: number }>;
  realpath(path: string): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  createExclusive(path: string, content: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
}

/** Read a host filesystem error code without depending on Node's error types. */
export function fileErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}
