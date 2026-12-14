/** One level-2 section of a skill document, with its heading kept verbatim. */
export interface SkillSection {
  heading: string;
  body: string;
  /** Zero-based position among the document's level-2 sections. */
  index: number;
}

export interface SkillDocument {
  title: string | undefined;
  sections: SkillSection[];
}

export interface BriefSection extends SkillSection {
  tokens: number;
}

export interface SkillBrief {
  title: string;
  description: string;
  sections: BriefSection[];
  omitted: string[];
  sectionCount: number;
  budget: number;
  tokens: number;
  fullTokens: number;
  mode: "template" | "prose";
  markdown: string;
}

/** Rough token estimate used for budgeting. Four characters per token is close enough for prose. */
const TOKENS_PER_CHAR = 0.25;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length * TOKENS_PER_CHAR);
}

export function normaliseHeading(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/**
 * Split a skill document into its title and level-2 sections. `###` stays
 * inside its parent section so code fences and subheadings survive untouched.
 */
export function parseSkillDocument(markdown: string): SkillDocument {
  const body = markdown.replace(FRONTMATTER, "");
  const lines = body.split(/\r?\n/);
  const sections: SkillSection[] = [];
  let title: string | undefined;
  let current: { heading: string; lines: string[] } | undefined;
  let inFence = false;

  const flush = (): void => {
    if (current === undefined) return;
    sections.push({
      heading: current.heading,
      body: current.lines.join("\n").trim(),
      index: sections.length,
    });
  };

  for (const line of lines) {
    // A `## ` line inside a fenced example (an ADR template, an issue form) is
    // content, not a section heading.
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      current?.lines.push(line);
      continue;
    }
    if (!inFence && line.startsWith("## ")) {
      flush();
      current = { heading: line.slice(3).trim(), lines: [] };
      continue;
    }
    if (current === undefined) {
      if (title === undefined && !inFence && line.startsWith("# ")) title = line.slice(2).trim();
      continue;
    }
    current.lines.push(line);
  }
  flush();

  return { title, sections };
}

/**
 * Headings a brief prefers, in priority order. A heading matches by its
 * normalised text, so `## When to Use` and `## Sharp Edges (Common Pitfalls)`
 * both land in the right slot. Short decision and verification sections are
 * admitted before long prose, so a tight budget keeps the actionable parts.
 */
const PRIORITY_HEADINGS: readonly string[] = [
  "when to use",
  "when not to use",
  "decision guide",
  "decision table",
  "decision",
  "checklist",
  "verification",
  "core principles",
  "workflow",
  "sharp edges",
];

function matchesPriority(heading: string, priority: string): boolean {
  const normalised = normaliseHeading(heading);
  return normalised === priority || normalised.startsWith(`${priority} `);
}

/** Headings that mark a skill written to the repository's section template. */
const TEMPLATE_HEADINGS: readonly string[] = ["when to use", "workflow", "checklist", "verification"];

interface SectionPlan {
  mode: "template" | "prose";
  /** Candidates in admission order. */
  candidates: SkillSection[];
}

function planSections(document: SkillDocument): SectionPlan {
  const bodySections = document.sections.filter((section) => section.body.trim() !== "");
  const templated = bodySections.some((section) =>
    TEMPLATE_HEADINGS.some((template) => matchesPriority(section.heading, template)),
  );

  if (templated) {
    const chosen = new Map<number, SkillSection>();
    for (const priority of PRIORITY_HEADINGS) {
      for (const section of bodySections) {
        if (chosen.has(section.index)) continue;
        if (matchesPriority(section.heading, priority)) {
          chosen.set(section.index, section);
          break;
        }
      }
    }
    // One matching heading is not a template; it is a chapter-style document
    // that happens to have a "When to use" section near the top.
    if (chosen.size >= 2) {
      return { mode: "template", candidates: [...chosen.values()] };
    }
  }

  // An original skill or a long chapter-style document: read from the top.
  return { mode: "prose", candidates: bodySections };
}

function wrapProse(text: string, width = 100): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line === "") {
      line = word;
    } else if (`${line} ${word}`.length <= width) {
      line = `${line} ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

export interface BriefInput {
  name: string;
  description: string;
  markdown: string;
  /** Absolute path recorded in the header comment. */
  source: string;
  budget?: number | undefined;
}

/**
 * Build a budgeted slice of one skill: the description plus whole sections
 * that change a decision, chosen by value and printed in document order.
 * Sections are never cut in half, so a workflow or checklist stays usable.
 */
export function buildSkillBrief(input: BriefInput): SkillBrief {
  const budget = Math.max(200, input.budget ?? 1200);
  const document = parseSkillDocument(input.markdown);
  // The comparison is against reading the file, frontmatter included.
  const fullTokens = estimateTokens(input.markdown);

  const descriptionLines = wrapProse(input.description);
  const descriptionBlock = descriptionLines.length === 0
    ? ""
    : `${descriptionLines.map((line) => `> ${line}`).join("\n")}\n`;
  let used = estimateTokens(descriptionBlock);

  const plan = planSections(document);
  const admitted: SkillSection[] = [];
  if (plan.mode === "prose") {
    // Keep a readable prefix: stop at the first section that does not fit.
    let skipped: SkillSection | undefined;
    for (const section of plan.candidates) {
      const tokens = estimateTokens(section.body);
      if (used + tokens > budget) {
        skipped ??= section;
        continue;
      }
      admitted.push(section);
      used += tokens;
    }
    // A short overview alone is not a useful brief; add the first chapter that
    // did not fit, whole, rather than stopping at a stub.
    const bodyTokens = used - estimateTokens(descriptionBlock);
    if (skipped !== undefined && bodyTokens < budget * 0.4) {
      admitted.push(skipped);
      used += estimateTokens(skipped.body);
    }
  } else {
    for (const section of plan.candidates) {
      const tokens = estimateTokens(section.body);
      if (used + tokens <= budget) {
        admitted.push(section);
        used += tokens;
      }
    }
  }
  // Never return a brief with no body: take the first section whole.
  if (admitted.length === 0 && plan.candidates[0] !== undefined) {
    admitted.push(plan.candidates[0]);
    used += estimateTokens(plan.candidates[0].body);
  }

  const ordered = [...admitted].sort((left, right) => left.index - right.index);
  const included: BriefSection[] = ordered.map((section) => ({
    ...section,
    tokens: estimateTokens(section.body),
  }));

  const omitted = document.sections
    .filter((section) => !included.some((chosen) => chosen.index === section.index))
    .map((section) => section.heading);

  const header = `<!-- wa skills brief: ${input.name} · ~${used} of ~${fullTokens} tokens · ` +
    `${included.length} of ${document.sections.length} sections · ${input.source} -->`;

  const title = document.title ?? input.name;
  const parts: string[] = [header, `# ${title}`, descriptionBlock.trimEnd()];
  for (const section of included) {
    parts.push(`## ${section.heading}`, section.body);
  }

  return {
    title,
    description: input.description,
    sections: included,
    omitted,
    sectionCount: document.sections.length,
    budget,
    tokens: used,
    fullTokens,
    mode: plan.mode,
    markdown: `${parts.filter((part) => part !== "").join("\n\n")}\n`,
  };
}
