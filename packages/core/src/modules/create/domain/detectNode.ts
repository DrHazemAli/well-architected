import type { Evidence, ProjectInventory } from "./types.js";
import {
  baseName,
  dependencyKeys,
  filePaths,
  manifestPaths,
  parsePackageJson,
  type DetectionCandidate,
} from "./detectUtils.js";

export function detectNode(inventory: ProjectInventory): DetectionCandidate | null {
  const packagePaths = manifestPaths(inventory, (path) => baseName(path) === "package.json");
  const tsconfig = filePaths(inventory, (path) => baseName(path) === "tsconfig.json");
  const tsSources = filePaths(inventory, (path) => /\.(ts|tsx|mts|cts)$/.test(path));
  const jsSources = filePaths(inventory, (path) => /\.(js|jsx|mjs|cjs)$/.test(path));
  if (packagePaths.length === 0 && tsconfig.length === 0 && tsSources.length === 0 && jsSources.length === 0) {
    return null;
  }
  const evidence: Evidence[] = [];
  const deps = new Set<string>();
  let name: string | undefined;
  for (const path of packagePaths) {
    const text = inventory.manifests[path];
    const parsed = text === undefined ? null : parsePackageJson(text);
    if (parsed === null) {
      evidence.push({ source: path, detail: "package.json could not be parsed" });
      continue;
    }
    if (typeof parsed.name === "string" && parsed.name.trim() !== "" && name === undefined) name = parsed.name.trim();
    for (const key of [...dependencyKeys(parsed.dependencies), ...dependencyKeys(parsed.devDependencies)]) {
      deps.add(key);
    }
    evidence.push({ source: path, detail: "package manifest" });
  }
  const frameworkOrder = ["next", "@nestjs/core", "vite", "express"];
  let framework = "plain";
  for (const dep of frameworkOrder) {
    if (!deps.has(dep)) continue;
    framework = dep === "@nestjs/core" ? "nest" : dep;
    evidence.push({ source: packagePaths[0] ?? "package.json", detail: `dependency ${dep}` });
    break;
  }
  const isTypeScript = tsconfig.length > 0 || deps.has("typescript") || tsSources.length > 0;
  if (tsconfig.length > 0 && tsconfig[0] !== undefined) evidence.push({ source: tsconfig[0], detail: "TypeScript config" });
  else if (deps.has("typescript")) evidence.push({ source: packagePaths[0] ?? "package.json", detail: "dependency typescript" });
  else if (tsSources[0] !== undefined) evidence.push({ source: tsSources[0], detail: "TypeScript source" });
  if (!isTypeScript && jsSources[0] !== undefined) evidence.push({ source: jsSources[0], detail: "JavaScript source" });
  return {
    language: isTypeScript ? "typescript" : "javascript",
    framework: isTypeScript ? framework : framework === "nest" ? "plain" : framework,
    ...(name === undefined ? {} : { name }),
    evidence,
    manifests: packagePaths.length + tsconfig.length,
    sources: isTypeScript ? tsSources.length : jsSources.length,
  };
}
