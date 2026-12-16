import { detectNode } from "./detectNode.js";
import { baseName, filePaths, manifestPaths, type DetectionCandidate } from "./detectUtils.js";
import type { DetectionResult, Evidence, ProjectInventory } from "./types.js";

function detectPython(inventory: ProjectInventory): DetectionCandidate | null {
  const pyproject = manifestPaths(inventory, (path) => baseName(path) === "pyproject.toml");
  const requirements = manifestPaths(inventory, (path) => /^requirements.*\.txt$/.test(baseName(path)));
  const manage = filePaths(inventory, (path) => baseName(path) === "manage.py");
  const sources = filePaths(inventory, (path) => path.endsWith(".py") && baseName(path) !== "manage.py");
  if (pyproject.length === 0 && requirements.length === 0 && manage.length === 0 && sources.length === 0) return null;
  const evidence: Evidence[] = [];
  const combined = [...pyproject, ...requirements].map((path) => (inventory.manifests[path] ?? "").toLowerCase()).join("\n");
  let framework = "plain";
  if (manage.length > 0) {
    framework = "django";
    evidence.push({ source: manage[0] ?? "manage.py", detail: "Django management entry point" });
  } else {
    const order: readonly (readonly [string, string])[] = [["django", "django"], ["fastapi", "fastapi"], ["flask", "flask"]];
    for (const [token, detectedFramework] of order) {
      if (combined.includes(token)) {
        framework = detectedFramework;
        evidence.push({ source: pyproject[0] ?? requirements[0] ?? "requirements.txt", detail: `dependency ${token}` });
        break;
      }
    }
  }
  if (pyproject[0] !== undefined) evidence.push({ source: pyproject[0], detail: "Python project manifest" });
  else if (requirements[0] !== undefined) evidence.push({ source: requirements[0], detail: "Python requirements" });
  if (sources[0] !== undefined) evidence.push({ source: sources[0], detail: "Python source" });
  let name: string | undefined;
  if (pyproject[0] !== undefined) {
    const match = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(inventory.manifests[pyproject[0]] ?? "");
    if (match?.[1] !== undefined) name = match[1].trim();
  }
  return {
    language: "python",
    framework,
    ...(name === undefined ? {} : { name }),
    evidence,
    manifests: pyproject.length + requirements.length,
    sources: sources.length + manage.length,
  };
}

function detectDotnet(inventory: ProjectInventory): DetectionCandidate | null {
  const projects = manifestPaths(inventory, (path) => path.endsWith(".csproj"));
  const solutions = filePaths(inventory, (path) => path.endsWith(".sln"));
  const sources = filePaths(inventory, (path) => /\.(cs|razor)$/.test(path));
  if (projects.length === 0 && solutions.length === 0 && sources.length === 0) return null;
  const evidence: Evidence[] = [];
  const razor = sources.some((path) => path.endsWith(".razor"));
  let framework = "console";
  let name: string | undefined;
  for (const path of projects) {
    const text = inventory.manifests[path] ?? "";
    evidence.push({ source: path, detail: "C# project manifest" });
    if (/Microsoft\.NET\.Sdk\.(Web)/.test(text) && framework !== "blazor") {
      framework = "aspnet-core";
      evidence.push({ source: path, detail: "Microsoft.NET.Sdk.Web" });
    }
    if (/Microsoft\.NET\.Sdk\.(Razor|BlazorWebAssembly)/.test(text)) {
      framework = "blazor";
      evidence.push({ source: path, detail: "Blazor/Razor SDK" });
    }
    if (name === undefined) {
      const match = /<AssemblyName>([^<]+)<\/AssemblyName>/.exec(text);
      name = match?.[1]?.trim() ?? baseName(path).replace(/\.csproj$/, "");
    }
  }
  if (solutions[0] !== undefined) evidence.push({ source: solutions[0], detail: "solution file" });
  if (razor) {
    framework = "blazor";
    evidence.push({ source: sources.find((path) => path.endsWith(".razor")) ?? "App.razor", detail: "Razor component" });
  } else if (projects.length === 0 && sources[0] !== undefined) {
    evidence.push({ source: sources[0], detail: "C# source" });
  }
  return {
    language: "dotnet",
    framework,
    ...(name === undefined ? {} : { name }),
    evidence,
    manifests: projects.length + solutions.length,
    sources: sources.length,
  };
}

function detectGo(inventory: ProjectInventory): DetectionCandidate | null {
  const modules = manifestPaths(inventory, (path) => baseName(path) === "go.mod");
  const sources = filePaths(inventory, (path) => path.endsWith(".go"));
  if (modules.length === 0 && sources.length === 0) return null;
  const evidence: Evidence[] = [];
  let name: string | undefined;
  if (modules[0] !== undefined) {
    evidence.push({ source: modules[0], detail: "Go module manifest" });
    const match = /^\s*module\s+(\S+)/m.exec(inventory.manifests[modules[0]] ?? "");
    if (match?.[1] !== undefined) name = match[1].split("/").pop();
  } else if (sources[0] !== undefined) {
    evidence.push({ source: sources[0], detail: "Go source" });
  }
  return {
    language: "go",
    framework: "standard",
    ...(name === undefined ? {} : { name }),
    evidence,
    manifests: modules.length,
    sources: sources.length,
  };
}

/** Pure deterministic detection over a collected inventory; manifests beat source fallbacks. */
export function detectProject(inventory: ProjectInventory): DetectionResult {
  const candidates = [detectNode(inventory), detectPython(inventory), detectDotnet(inventory), detectGo(inventory)]
    .filter((entry): entry is DetectionCandidate => entry !== null);
  if (candidates.length === 0) return { detected: false, evidence: [] };
  candidates.sort((left, right) => {
    const leftScore = (left.manifests > 0 ? 1000 : 0) + Math.min(left.sources, 50);
    const rightScore = (right.manifests > 0 ? 1000 : 0) + Math.min(right.sources, 50);
    return rightScore - leftScore || left.language.localeCompare(right.language);
  });
  const best = candidates[0];
  if (best === undefined) return { detected: false, evidence: [] };
  return {
    detected: true,
    language: best.language,
    framework: best.framework,
    ...(best.name === undefined ? {} : { name: best.name }),
    evidence: best.evidence,
  };
}
