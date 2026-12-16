import type { ModuleTree } from "./types.js";

export const RESERVED_STEMS = new Set(["overview", "module_tree", "first_module_tree", "metadata", "index"]);

const UNSAFE_FILENAME_CHARS = new Set(["/", "\\", ":", "*", "?", '"', "<", ">", "|", "\0", "&"]);

export function sanitizeModuleName(name: string): string {
  let cleaned = "";
  for (const ch of String(name).trim()) cleaned += UNSAFE_FILENAME_CHARS.has(ch) ? "_" : ch;
  cleaned = cleaned.replace(/ /g, "_").replace(/^[._]+|[._]+$/g, "");
  return cleaned || "module";
}

export function collectModuleTreeNames(tree: ModuleTree): Set<string> {
  const names = new Set<string>();
  const stack: ModuleTree[] = [tree];
  while (stack.length > 0) {
    const level = stack.pop()!;
    if (typeof level !== "object" || level === null) continue;
    for (const [name, info] of Object.entries(level)) {
      names.add(name);
      if (info && typeof info === "object" && info.children && typeof info.children === "object") {
        stack.push(info.children);
      }
    }
  }
  return names;
}

export function resolveUniqueName(name: string, parentName: string | null | undefined, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  let prefixed = name;
  if (parentName) {
    const prefixedCandidate = `${sanitizeModuleName(parentName)}_${name}`;
    if (!taken.has(prefixedCandidate)) return prefixedCandidate;
    prefixed = prefixedCandidate;
  }
  let suffix = 2;
  while (taken.has(`${prefixed}_${suffix}`)) suffix += 1;
  return `${prefixed}_${suffix}`;
}

export function normalizeSubModuleSpecs(
  subModuleSpecs: Record<string, unknown>,
  parentName: string | null | undefined,
  moduleTree: ModuleTree,
  existingStems: Iterable<string> = [],
): Record<string, string> {
  const taken = new Set<string>([...collectModuleTreeNames(moduleTree), ...existingStems, ...RESERVED_STEMS]);
  const nameMap: Record<string, string> = {};
  for (const requestedName of Object.keys(subModuleSpecs)) {
    const finalName = resolveUniqueName(sanitizeModuleName(requestedName), parentName, taken);
    taken.add(finalName);
    nameMap[requestedName] = finalName;
  }
  return nameMap;
}

export interface SubModulePlan {
  nameMap: Record<string, string>;
  skipped: Record<string, string>;
}

export function planSubModuleSpecs(
  subModuleSpecs: Record<string, unknown>,
  parentName: string | null | undefined,
  moduleTree: ModuleTree,
  existingStems: Iterable<string> = [],
): SubModulePlan {
  const taken = new Set<string>([...collectModuleTreeNames(moduleTree), ...existingStems, ...RESERVED_STEMS]);
  const plan: SubModulePlan = { nameMap: {}, skipped: {} };
  for (const requestedName of Object.keys(subModuleSpecs)) {
    const name = sanitizeModuleName(requestedName);
    let finalName: string;
    if (!taken.has(name)) finalName = name;
    else {
      const prefixed = parentName ? `${sanitizeModuleName(parentName)}_${name}` : name;
      if (taken.has(prefixed)) {
        const existing = taken.has(name) ? name : prefixed;
        plan.skipped[requestedName] = `already documented as ${existing}.md; do not request it again`;
        continue;
      }
      finalName = prefixed;
    }
    taken.add(finalName);
    plan.nameMap[requestedName] = finalName;
  }
  return plan;
}

export function dedupeModuleTreeNames(moduleTree: ModuleTree): ModuleTree {
  const taken = new Set<string>(RESERVED_STEMS);
  const dedupeLevel = (level: ModuleTree, parentName: string | null): ModuleTree => {
    const result: ModuleTree = {};
    for (const [name, info] of Object.entries(level)) {
      const finalName = resolveUniqueName(sanitizeModuleName(name), parentName, taken);
      taken.add(finalName);
      let copied = info;
      if (info && typeof info === "object" && info.children && typeof info.children === "object") {
        copied = { ...info, children: dedupeLevel(info.children, finalName) };
      }
      result[finalName] = copied;
    }
    return result;
  };
  return dedupeLevel(moduleTree, null);
}

export function skippedReport(skipped: Record<string, string>): string {
  if (Object.keys(skipped).length === 0) return "No sub-modules were generated.";
  const items = Object.entries(skipped).map(([name, reason]) => `'${name}' (${reason})`).join(", ");
  return `Skipped sub-modules: ${items}. Do NOT call generate_sub_module_documentation again for these. Link existing pages only when reported as already documented; document undelegated files directly in the parent page. For merged requests, use the surviving module page reported above.`;
}
