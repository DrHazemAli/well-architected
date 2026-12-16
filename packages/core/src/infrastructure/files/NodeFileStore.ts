import {
  chmod,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import type { DirectoryEntry, FileStore } from "../../kernel/files.js";

export class NodeFileStore implements FileStore {
  async readText(path: string): Promise<string> {
    return readFile(path, "utf8");
  }

  async readBytes(path: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(path));
  }

  async writeBytes(path: string, content: Uint8Array): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }

  async writeText(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, "utf8");
  }

  async writeTextAtomic(path: string, content: string): Promise<void> {
    await atomicWriteText(path, content);
  }

  async appendText(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(path, "a");
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async exists(path: string): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  }

  async isFile(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isFile();
    } catch {
      return false;
    }
  }

  async mkdir(path: string, recursive = true): Promise<void> {
    await mkdir(path, { recursive });
  }

  async rmdir(path: string): Promise<void> {
    await rmdir(path);
  }

  async remove(path: string, options: { recursive?: boolean; force?: boolean } = {}): Promise<void> {
    await rm(path, { recursive: options.recursive ?? false, force: options.force ?? false });
  }

  async readdir(path: string): Promise<DirectoryEntry[]> {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      isFile: () => entry.isFile(),
      isDirectory: () => entry.isDirectory(),
    }));
  }

  async stat(path: string): Promise<{ isFile: boolean; isDirectory: boolean; size: number; mtimeMs: number }> {
    const result = await stat(path);
    return {
      isFile: result.isFile(),
      isDirectory: result.isDirectory(),
      size: result.size,
      mtimeMs: result.mtimeMs,
    };
  }

  async realpath(path: string): Promise<string> {
    return realpath(path);
  }

  async rename(from: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
  }

  async createExclusive(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(path, "wx");
    try {
      await handle.writeFile(content, "utf8");
    } finally {
      await handle.close();
    }
  }

  async chmod(path: string, mode: number): Promise<void> {
    await chmod(path, mode);
  }
}

/** Write through a sibling temp file so readers never observe a partial artifact. */
export async function atomicWriteText(path: string, content: string): Promise<void> {
  const temporary = join(dirname(path), `.${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(temporary, content, "utf8");
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
