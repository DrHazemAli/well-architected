import { tokenize } from "../../../kernel/text.js";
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
