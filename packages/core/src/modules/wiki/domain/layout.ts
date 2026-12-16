import type { ModuleTree, WikiLayout } from "./types.js";
import { iterTreePaths } from "./graph.js";
export { sanitizeModuleName } from "./naming.js";

export const DEFAULT_LAYOUT: WikiLayout = "hierarchical";
export const LAYOUTS: readonly WikiLayout[] = ["hierarchical", "flat"];
export const OVERVIEW_STEM = "overview";
export const OVERVIEW_FILENAME = "overview.md";

export function normalizeLayout(layout: string | null | undefined): WikiLayout {
  return layout === "flat" ? "flat" : "hierarchical";
}

export function moduleDocRelpath(modulePath: readonly string[], layout: string | null | undefined): string {
  if (modulePath.length === 0) return OVERVIEW_FILENAME;
  if (normalizeLayout(layout) === "flat") return `${modulePath[modulePath.length - 1]}.md`;
  return [...modulePath.slice(0, -1), `${modulePath[modulePath.length - 1]}.md`].join("/");
}

export function moduleDocFile(moduleName: string, modulePath: readonly string[] | null | undefined, layout: string | null | undefined): string {
  if (!modulePath || modulePath.length === 0) return `${moduleName}.md`;
  return moduleDocRelpath(modulePath, layout);
}

export function docRelpaths(tree: ModuleTree, layout: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = { overview: OVERVIEW_FILENAME };
  for (const entry of iterTreePaths(tree)) {
    const name = entry.path[entry.path.length - 1]!;
    if (!(name in result)) result[name] = moduleDocRelpath(entry.path, layout);
  }
  return result;
}

export function relativeLink(fromRel: string, toRel: string): string {
  const fromParts = fromRel.split("/").slice(0, -1);
  const toParts = toRel.split("/");
  let common = 0;
  while (common < fromParts.length && common < toParts.length - 1 && fromParts[common] === toParts[common]) common += 1;
  const up = fromParts.length - common;
  return `${"../".repeat(up)}${toParts.slice(common).join("/")}`;
}

const LINK_RE = /(\[[^\]\n]*\]\(\s*<?)([^)\s<>#]+\.md)((?:#[^)\s>]*)?>?(?:\s+"[^"]*")?\s*\))/g;
const FENCE_RE = /^\s*(```|~~~)/;

function decodeUriPart(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

/** Rewrite relative markdown links inside a page to canonical layout paths. */
export function rewritePageLinks(text: string, pageRel: string, relpaths: Readonly<Record<string, string>>): string {
  const lower: Record<string, string> = {};
  for (const [key, value] of Object.entries(relpaths)) lower[key.toLowerCase()] = value;
  const fix = (full: string, prefix: string, target: string, suffix: string): string => {
    if (target.includes("://") || target.startsWith("/")) return full;
    const base = target.includes("/") ? target.slice(target.lastIndexOf("/") + 1) : target;
    const stem = decodeUriPart(base).slice(0, -3);
    const dest = relpaths[stem] ?? lower[stem.toLowerCase()];
    if (dest === undefined) return full;
    return `${prefix}${relativeLink(pageRel, dest)}${suffix}`;
  };
  const out: string[] = [];
  let inFence = false;
  for (const line of text.split("\n")) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      out.push(line);
    } else if (inFence || !line.includes(".md")) out.push(line);
    else out.push(line.replace(LINK_RE, (full, prefix: string, target: string, suffix: string) => fix(full, prefix, target, suffix)));
  }
  return out.join("\n");
}

export function pageTitleFromMarkdown(text: string): string | undefined {
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    const stripped = line.trim();
    if (stripped.startsWith("```") || stripped.startsWith("~~~")) { inFence = !inFence; continue; }
    if (!inFence && stripped.startsWith("# ")) {
      const title = stripped.slice(2).trim().replace(/^#+|#+$/g, "").trim();
      return title || undefined;
    }
  }
  return undefined;
}
