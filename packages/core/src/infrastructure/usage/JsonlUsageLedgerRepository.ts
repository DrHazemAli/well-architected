import { join } from "node:path";

import { isRecord } from "../../kernel/values.js";
import type { Clock, Scheduler } from "../../kernel/clock.js";
import { SystemClock, SystemScheduler } from "../clock.js";
import { InputError } from "../../kernel/errors.js";
import type { Environment } from "../../platform/environment.js";
import { waStateDir } from "../../platform/environment.js";
import type { FileStore } from "../../kernel/files.js";
import { DirectoryLock } from "../../platform/lock.js";
import type { UsageEntry, UsageLedgerRepository } from "../../platform/usage/accounting.js";

const DEFAULT_MAX_LEDGER_BYTES = 5_000_000;


function parseEntry(value: unknown, line: number): UsageEntry {
  if (!isRecord(value) || value.schema_version !== 1) {
    throw new InputError("usage-ledger", `Usage ledger line ${line} is not a schema version 1 entry`);
  }
  const requiredStrings = ["timestamp", "provider", "model", "pricing_source"];
  for (const key of requiredStrings) {
    if (typeof value[key] !== "string") {
      throw new InputError("usage-ledger", `Usage ledger line ${line} is missing ${key}`);
    }
  }
  if (value.pricing_source !== "config" && value.pricing_source !== "provider" && value.pricing_source !== "unpriced") {
    throw new InputError("usage-ledger", `Usage ledger line ${line} has invalid pricing_source`);
  }
  const requiredNumbers = ["requests", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"];
  for (const key of requiredNumbers) {
    if (typeof value[key] !== "number" || !Number.isFinite(value[key])) {
      throw new InputError("usage-ledger", `Usage ledger line ${line} is missing ${key}`);
    }
  }
  if (value.cost_usd !== null && (typeof value.cost_usd !== "number" || !Number.isFinite(value.cost_usd))) {
    throw new InputError("usage-ledger", `Usage ledger line ${line} has invalid cost_usd`);
  }
  if (value.priced_model !== null && typeof value.priced_model !== "string") {
    throw new InputError("usage-ledger", `Usage ledger line ${line} has invalid priced_model`);
  }
  if (value.entry_id !== undefined && typeof value.entry_id !== "string") {
    throw new InputError("usage-ledger", `Usage ledger line ${line} has invalid entry_id`);
  }
  if (value.idempotency_key !== undefined && typeof value.idempotency_key !== "string") {
    throw new InputError("usage-ledger", `Usage ledger line ${line} has invalid idempotency_key`);
  }
  return value as unknown as UsageEntry;
}

export class JsonlUsageLedgerRepository implements UsageLedgerRepository {
  private readonly lock: DirectoryLock;
  private readonly maxBytes: number;

  constructor(
    private readonly files: FileStore,
    private readonly env: Environment,
    clock: Clock = new SystemClock(),
    options: { maxBytes?: number; scheduler?: Scheduler } = {},
  ) {
    this.lock = new DirectoryLock(files, clock, options.scheduler ?? new SystemScheduler(), { label: "Usage ledger", errorCode: "usage-ledger-lock" });
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_LEDGER_BYTES;
  }

  path(): string {
    return join(waStateDir(this.env), "usage", "ledger.jsonl");
  }

  private archivePath(): string {
    return `${this.path()}.1`;
  }

  private lockPath(): string {
    return `${this.path()}.lock`;
  }

  private async readEntries(file: string, allowPartialTail: boolean, lineOffset: number): Promise<{ entries: UsageEntry[]; lines: number }> {
    if (!(await this.files.exists(file))) return { entries: [], lines: 0 };
    let text: string;
    try {
      text = await this.files.readText(file);
    } catch (error) {
      throw new InputError("usage-ledger", `Could not read usage ledger: ${error instanceof Error ? error.message : String(error)}`);
    }
    const rawLines = text.split("\n");
    const limit = allowPartialTail && !text.endsWith("\n") ? rawLines.length - 1 : rawLines.length;
    const entries: UsageEntry[] = [];
    for (let index = 0; index < limit; index += 1) {
      const line = rawLines[index]!;
      if (line.trim() === "") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch {
        throw new InputError("usage-ledger", `Usage ledger line ${lineOffset + index + 1} is not valid JSON`);
      }
      entries.push(parseEntry(parsed, lineOffset + index + 1));
    }
    return { entries, lines: limit };
  }

  private async listUnlocked(): Promise<UsageEntry[]> {
    const archive = await this.readEntries(this.archivePath(), false, 0);
    const active = await this.readEntries(this.path(), true, archive.lines);
    return [...archive.entries, ...active.entries];
  }

  /** Drop an unterminated tail left by a crashed writer before adding a record. */
  private async repairPartialTail(path: string): Promise<void> {
    if (!(await this.files.exists(path))) return;
    const text = await this.files.readText(path);
    if (text === "" || text.endsWith("\n")) return;
    const lastNewline = text.lastIndexOf("\n");
    if (lastNewline < 0) {
      await this.files.remove(path, { force: true });
      return;
    }
    await this.files.writeTextAtomic(path, text.slice(0, lastNewline + 1));
  }

  async append(entry: UsageEntry): Promise<void> {
    const release = await this.lock.acquire(this.lockPath());
    try {
      if (entry.idempotency_key !== undefined) {
        const existing = await this.listUnlocked();
        if (existing.some((candidate) => candidate.idempotency_key === entry.idempotency_key)) return;
      }
      const path = this.path();
      await this.repairPartialTail(path);
      const stat = await this.files.stat(path).catch(() => null);
      if (stat !== null && stat.size >= this.maxBytes) {
        if (await this.files.exists(this.archivePath())) await this.files.remove(this.archivePath(), { force: true });
        await this.files.rename(path, this.archivePath());
      }
      await this.files.appendText(path, `${JSON.stringify(entry)}\n`);
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError("usage-ledger", `Could not append usage ledger: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await release();
    }
  }

  async list(): Promise<UsageEntry[]> {
    const release = await this.lock.acquire(this.lockPath());
    try {
      return await this.listUnlocked();
    } finally {
      await release();
    }
  }
}
