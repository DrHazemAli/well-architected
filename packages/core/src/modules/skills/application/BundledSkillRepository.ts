import { InputError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import type { SkillAssetLocator, SkillCatalog, SkillCheck, SkillRecord, SkillRepository } from "../domain/index.js";

interface RawSkill {
  name?: unknown;
  description?: unknown;
  tags?: unknown;
  path?: unknown;
  category?: unknown;
  checks?: unknown;
}

interface RawCheck {
  id?: unknown;
  script?: unknown;
  summary?: unknown;
  usage?: unknown;
}

interface RawIndex {
  schema_version?: unknown;
  skills?: unknown;
}

const CHECK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class BundledSkillRepository implements SkillRepository {
  private cached: SkillCatalog | undefined;

  constructor(
    private readonly files: FileStore,
    private readonly assets: SkillAssetLocator,
  ) {}

  async load(): Promise<SkillCatalog> {
    if (this.cached !== undefined) return this.cached;

    let raw: string;
    try {
      raw = await this.files.readText(this.assets.skillIndexPath());
    } catch {
      throw new InputError("skill-index", "The bundled skill index is unreadable");
    }

    let parsed: RawIndex;
    try {
      parsed = JSON.parse(raw) as RawIndex;
    } catch {
      throw new InputError("skill-index", "The bundled skill index is not valid JSON");
    }
    if (parsed.schema_version !== 1 || !Array.isArray(parsed.skills)) {
      throw new InputError("skill-index", "The bundled skill index has an unsupported format");
    }

    const skills = parsed.skills.map((entry, index) => this.toSkill(entry, index));
    this.cached = { schemaVersion: 1, skills };
    return this.cached;
  }

  private toSkill(value: unknown, index: number): SkillRecord {
    if (typeof value !== "object" || value === null) {
      throw new InputError("skill-index", `Skill entry ${index} is not an object`);
    }
    const entry = value as RawSkill;
    if (
      typeof entry.name !== "string" ||
      typeof entry.description !== "string" ||
      typeof entry.category !== "string" ||
      typeof entry.path !== "string" ||
      !Array.isArray(entry.tags) ||
      !entry.tags.every((tag) => typeof tag === "string")
    ) {
      throw new InputError("skill-index", `Skill entry ${index} is missing required fields`);
    }
    return {
      name: entry.name,
      description: entry.description,
      tags: entry.tags,
      path: entry.path,
      category: entry.category,
      localPath: this.assets.skillFile(entry.path),
      checks: this.toChecks(entry.checks, entry.name, index),
    };
  }

  /** `checks` is optional; older indexes have none. A malformed entry fails closed. */
  private toChecks(value: unknown, skill: string, index: number): SkillCheck[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      throw new InputError("skill-index", `Skill entry ${index} has a malformed checks list`);
    }
    return value.map((raw: unknown) => {
      const check = (typeof raw === "object" && raw !== null ? raw : {}) as RawCheck;
      if (
        typeof check.id !== "string" ||
        !CHECK_ID.test(check.id) ||
        typeof check.script !== "string" ||
        !check.script.endsWith(".py") ||
        typeof check.summary !== "string" ||
        typeof check.usage !== "string"
      ) {
        throw new InputError("skill-index", `Skill "${skill}" has a malformed check entry`);
      }
      return {
        id: check.id,
        script: check.script,
        summary: check.summary,
        usage: check.usage,
        // skillFile() rejects any path that leaves the skill root.
        localPath: this.assets.skillFile(check.script),
      };
    });
  }
}
