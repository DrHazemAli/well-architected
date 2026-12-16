import { InputError } from "../../core/errors.js";
import type { FileStore } from "../../core/files.js";
import { tokenize } from "../../core/text.js";
export interface SkillAssetLocator {
  skillIndexPath(): string;
  skillFile(indexPath: string): string;
}

/** A deterministic check a skill ships: a Python script with a documented contract. */
export interface SkillCheck {
  id: string;
  /** Repository-relative path, for example `skills/software-engineering/x/scripts/tool.py`. */
  script: string;
  summary: string;
  usage: string;
  /** Absolute path to the script in the bundled or checked-out skill tree. */
  localPath: string;
}

export interface SkillRecord {
  name: string;
  description: string;
  tags: string[];
  path: string;
  category: string;
  localPath: string;
  checks: SkillCheck[];
}

export interface SkillCatalog {
  schemaVersion: number;
  skills: SkillRecord[];
}

export interface SkillRepository {
  load(): Promise<SkillCatalog>;
}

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

const CHECK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface RawIndex {
  schema_version?: unknown;
  skills?: unknown;
}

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

export interface SkillMatch {
  skill: SkillRecord;
  score: number;
  reasons: string[];
}

export type RoutingStatus = "matched" | "ambiguous" | "no-match";

export interface RoutingResult {
  query: string;
  status: RoutingStatus;
  candidates: SkillMatch[];
  recommended?: SkillMatch;
}

const BUILD_VERBS = new Set(["build", "make", "create", "develop", "write", "implement", "start", "code"]);
const GENERIC_DELIVERABLES = new Set([
  "app", "application", "website", "site", "system", "platform", "tool", "dashboard",
  "something", "project", "software", "program", "product", "page", "bot",
]);
const FILLER = new Set(["me", "us", "new", "simple", "nice", "good", "better", "cool", "quick", "small", "some", "just"]);

/** Name of the skill that asks WHAT, WHY, PROBLEM and GOAL before building. */
export const CLARIFICATION_SKILL = "requirements-clarification";

/**
 * True for a request that names only a generic deliverable, such as
 * "build me an app" or "make a dashboard": a build verb, a generic noun, and
 * at most one other content word. Lexical and conservative on purpose: a
 * request with a domain word ("build a CRM for dentists") is not flagged.
 */
export function isUnderspecifiedRequest(query: string): boolean {
  const tokens = tokenize(query);
  const hasVerb = tokens.some((token) => BUILD_VERBS.has(token));
  const hasDeliverable = tokens.some((token) => GENERIC_DELIVERABLES.has(token));
  if (!hasVerb || !hasDeliverable) return false;
  const rest = tokens.filter(
    (token) => !BUILD_VERBS.has(token) && !GENERIC_DELIVERABLES.has(token) && !FILLER.has(token),
  );
  return rest.length <= 1;
}

/**
 * Deterministic lexical routing. It intentionally favours explicit tags and
 * name tokens over prose, so a task like "OpenAPI REST contract" selects
 * api-design without a model call.
 */
export class SkillRouter {
  route(query: string, catalog: SkillCatalog, limit = 5): RoutingResult {
    const queryTokens = new Set(tokenize(query));
    const queryLower = query.toLowerCase().trim();

    if (queryTokens.size === 0) {
      return { query, status: "no-match", candidates: [] };
    }

    const matches = catalog.skills
      .map((skill) => this.score(skill, queryTokens, queryLower))
      .filter((match) => match.score > 0)
      .sort((left, right) => right.score - left.score || left.skill.name.localeCompare(right.skill.name))
      .slice(0, Math.max(1, limit));

    // A vague build request goes to clarification first, whatever else matched.
    const clarification = catalog.skills.find((skill) => skill.name === CLARIFICATION_SKILL);
    if (clarification !== undefined && isUnderspecifiedRequest(query)) {
      const others = matches.filter((match) => match.skill.name !== CLARIFICATION_SKILL);
      const first: SkillMatch = {
        skill: clarification,
        score: Math.max(10, (others[0]?.score ?? 0) + 1),
        reasons: ["underspecified request: ask WHAT, WHY, PROBLEM and GOAL before building"],
      };
      return {
        query,
        status: "matched",
        candidates: [first, ...others].slice(0, Math.max(1, limit)),
        recommended: first,
      };
    }

    const top = matches[0];
    if (top === undefined || top.score < 4) {
      return { query, status: "no-match", candidates: matches.slice(0, limit) };
    }

    const runnerUp = matches[1];
    const ambiguous = runnerUp !== undefined && runnerUp.score >= Math.ceil(top.score * 0.85);
    return {
      query,
      status: ambiguous ? "ambiguous" : "matched",
      candidates: matches,
      recommended: top,
    };
  }

  private score(skill: SkillRecord, queryTokens: Set<string>, queryLower: string): SkillMatch {
    let score = 0;
    const reasons: string[] = [];
    const nameTokens = new Set(tokenize(skill.name.replace(/[-_/]/g, " ")));
    const descriptionTokens = new Set(tokenize(skill.description));
    const categoryTokens = new Set(tokenize(skill.category.replace(/[-_/]/g, " ")));

    const nameHits = [...nameTokens].filter((token) => queryTokens.has(token));
    if (nameHits.length > 0) {
      score += nameHits.length * 5;
      reasons.push(`name: ${nameHits.join(", ")}`);
    }

    for (const tag of skill.tags) {
      const tagTokens = [...new Set(tokenize(tag.replace(/[-_/]/g, " ")))];
      const hits = tagTokens.filter((token) => queryTokens.has(token));
      if (hits.length > 0) {
        score += hits.length * 4;
        reasons.push(`tag ${tag}`);
      }
    }

    const descriptionHits = [...descriptionTokens].filter((token) => queryTokens.has(token));
    if (descriptionHits.length > 0) {
      score += Math.min(descriptionHits.length, 5) * 2;
      reasons.push(`description: ${descriptionHits.slice(0, 5).join(", ")}`);
    }

    const categoryHits = [...categoryTokens].filter((token) => queryTokens.has(token));
    if (categoryHits.length > 0) {
      score += categoryHits.length;
      reasons.push(`category: ${skill.category}`);
    }

    const namePhrase = skill.name.replace(/[-_/]/g, " ");
    if (queryLower.includes(namePhrase) || namePhrase.includes(queryLower)) {
      score += 3;
      reasons.push("name phrase");
    }

    return { skill, score, reasons };
  }
}

export function filterSkills(
  catalog: SkillCatalog,
  options: { category?: string; tag?: string } = {},
): SkillRecord[] {
  return catalog.skills.filter((skill) => {
    if (options.category !== undefined && !matchesCategory(skill, options.category)) return false;
    if (options.tag !== undefined) {
      const wanted = options.tag.toLowerCase();
      if (!skill.tags.some((tag) => tag.toLowerCase() === wanted)) return false;
    }
    return true;
  });
}

function matchesCategory(skill: SkillRecord, category: string): boolean {
  const wanted = category.toLowerCase().replace(/^\/+|\/+$/g, "");
  if (skill.category.toLowerCase() === wanted) return true;
  const pathCategory = skill.path.toLowerCase().replace(/^skills\//, "").split("/").slice(0, -2).join("/");
  return pathCategory === wanted || pathCategory.startsWith(`${wanted}/`);
}

/** Find a skill by exact name, then by case-insensitive name. */
export function findSkill(catalog: SkillCatalog, name: string): SkillRecord | undefined {
  const wanted = name.trim();
  return (
    catalog.skills.find((skill) => skill.name === wanted) ??
    catalog.skills.find((skill) => skill.name.toLowerCase() === wanted.toLowerCase())
  );
}

/** Category ids with their skill counts, sorted by id. */
export function categoryCounts(catalog: SkillCatalog): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const skill of catalog.skills) counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((left, right) => left.category.localeCompare(right.category));
}
