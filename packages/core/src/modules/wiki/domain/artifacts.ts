import type { CallRelationship, WikiNode, WikiSourceFile } from "./types.js";
import type { ArtifactIndex, ArtifactOptions } from "./types.js";
import { linesOf, makeNode } from "./analyzers/common.js";
import { commonDirectory, componentFiles, fileTokenCounts, getModuleTokenCount, nearestModule } from "./graph.js";
import { collectModuleTreeNames, resolveUniqueName } from "./naming.js";

export const ARTIFACT_TYPE = "artifact";
export const CLASS_PRIORITY = ["manifest", "build", "container", "ci", "packaging", "test_infra", "schema", "config", "script", "prose"] as const;
export const ARTIFACT_MODULE_NAME = "Build, Deployment and Configuration";
export const TRUNCATION_MARKER = "\n# [codewiki: truncated - showing first {shown} of {total} bytes]\n";
export const ARTIFACT_MIN_SHARE = 0.8;

const MANIFEST_NAMES = new Set([
  "package.json", "pyproject.toml", "setup.py", "setup.cfg", "Cargo.toml", "go.mod", "Gemfile",
  "pnpm-workspace.yaml", "lerna.json", "nx.json", "turbo.json", "composer.json", "pom.xml",
  "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "build.sbt",
  "Package.swift", "build.zig.zon", "lake-manifest.json", "lean-toolchain", "pubspec.yaml",
  "Pipfile", "environment.yml", "environment.yaml", "MANIFEST.in", "Procfile", "conda.yaml",
  "conda.yml",
]);
const MANIFEST_EXTS = new Set([".gemspec", ".csproj", ".fsproj", ".vbproj", ".sln", ".podspec"]);
const MANIFEST_RES = [/^requirements.*\.txt$/, /^tsconfig.*\.json$/];
const BUILD_NAMES = new Set([
  "Makefile", "GNUmakefile", "makefile", "build.rs", "CMakeLists.txt", "Rakefile", "BUILD",
  "BUILD.gn", "BUILD.bazel", "WORKSPACE", "DEPS", "meson.build", "SConstruct", "SConscript",
  "build.xml", "gulpfile.js", "Gruntfile.js", "Herebyfile.mjs", "build.zig", "lakefile.lean",
  "lakefile.toml", "configure.ac", "configure.in", "Makefile.am", "acinclude.m4",
]);
const BUILD_EXTS = new Set([".gn", ".gni", ".gradle", ".rake", ".mk", ".cmake", ".bzl", ".ninja", ".sbt", ".am"]);
const CI_NAMES = new Set([".gitlab-ci.yml", "Jenkinsfile", ".travis.yml", "azure-pipelines.yml", "appveyor.yml", ".appveyor.yml", "bitbucket-pipelines.yml", "cloudbuild.yaml", "cloudbuild.yml", ".drone.yml"]);
const TEST_INFRA_NAMES = new Set(["pytest.ini", "tox.ini", "conftest.py", ".coveragerc", "codecov.yml", "karma.conf.js", ".nycrc", "noxfile.py"]);
const PACKAGING_EXTS = new Set([".spec", ".service", ".socket", ".timer", ".plist", ".nuspec", ".wxs", ".desktop"]);
const SCHEMA_EXTS = new Set([".proto", ".fbs", ".avsc", ".thrift", ".graphql", ".gql", ".capnp", ".xsd", ".wsdl"]);
const SCRIPT_EXTS = new Set([".sh", ".bash", ".zsh", ".ps1", ".bat", ".cmd"]);
const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock",
  "Pipfile.lock", "Cargo.lock", "go.sum", "Gemfile.lock", "composer.lock", "uv.lock",
  "bun.lock", "bun.lockb", "flake.lock", "pdm.lock",
]);
const DROP_SEGMENTS = new Set(["docs", "doc", "node_modules", "vendor", "third_party", "dist", ".git", "fixtures", "fixture", "testdata", "test_data", "__snapshots__"]);
const PROSE_EXTS = new Set([".md", ".mdx", ".rst", ".txt"]);
const SOURCE_EXTS = new Set([".py", ".js", ".ts", ".java", ".rb", ".go", ".rs", ".c", ".cpp", ".cs", ".php", ".kt", ".scala", ".sc", ".zig", ".lean", ".vue"]);

export function artifactFileNodeId(relativePath: string): string {
  return `${relativePath}::${relativePath.split("/").pop() ?? relativePath}`;
}

export function isArtifactNode(node: WikiNode): boolean {
  return node.component_type === ARTIFACT_TYPE;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

function matchesAnyPattern(path: string, name: string, patterns: readonly string[]): boolean {
  for (const raw of patterns) {
    const pattern = raw.trim();
    if (pattern === "") continue;
    if (pattern.includes("*") || pattern.includes("?")) {
      const re = new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
      if (re.test(path) || re.test(name)) return true;
    } else {
      const clean = pattern.replace(/\/$/, "");
      if (name === clean || path === clean || path.startsWith(`${clean}/`) || path.split("/").includes(clean)) return true;
    }
  }
  return false;
}

export function classifyArtifact(
  relativePath: string,
  size: number,
  options: ArtifactOptions,
  firstLine = "",
): string | null {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const segs = normalized.split("/").filter((part) => part !== "");
  const name = segs[segs.length - 1] ?? normalized;
  const lower = name.toLowerCase();
  const ext = extOf(name);
  const depth = segs.length - 1;
  const top = depth > 0 ? segs[0]! : "";
  if (size <= 0 || LOCKFILES.has(name)) return null;
  if (segs.slice(0, -1).some((seg) => DROP_SEGMENTS.has(seg)) && !(options.with_prose && (top === "docs" || top === "doc"))) return null;
  if (matchesAnyPattern(normalized, name, options.exclude_patterns)) return null;
  if (normalized.startsWith(".github/ISSUE_TEMPLATE/") || lower.startsWith("pull_request_template")) return null;
  if (["codeowners", "funding.yml"].includes(lower)) return null;

  if (PROSE_EXTS.has(ext) && !MANIFEST_RES.some((re) => re.test(name))) {
    if (!options.with_prose) return null;
    if (depth === 0 && (lower.startsWith("readme") || lower.startsWith("contributing"))) return "prose";
    if ((top === "docs" || top === "doc") && [".md", ".mdx", ".rst"].includes(ext)) return "prose";
    return null;
  }
  if ((normalized.startsWith(".github/workflows/") && [".yml", ".yaml"].includes(ext))
    || (normalized.startsWith(".github/actions/") && ["action.yml", "action.yaml"].includes(lower))
    || CI_NAMES.has(name) || ([".yml", ".yaml", ".sh"].includes(ext) && ["ci", ".circleci", ".buildkite", ".yamato"].includes(top))) return "ci";
  if (lower.startsWith("dockerfile") || lower.endsWith(".dockerfile") || lower === "containerfile"
    || /^(docker-)?compose[.\w-]*\.ya?ml$/.test(lower)
    || (top === "docker" && [".yml", ".yaml", ".sh", ".erb", ".conf", ".env", ".mk"].includes(ext))) return "container";
  if (MANIFEST_NAMES.has(name) || MANIFEST_EXTS.has(ext) || MANIFEST_RES.some((re) => re.test(name))) return "manifest";
  if (SOURCE_EXTS.has(ext)) {
    if (TEST_INFRA_NAMES.has(name) || /^(jest|vitest|playwright|cypress|wdio|mocha)\.(config|workspace)\.[\w.]+$/.test(lower) || lower.startsWith(".mocharc")) return "test_infra";
    if (BUILD_NAMES.has(name) || BUILD_EXTS.has(ext) || /(webpack|rollup|vite|esbuild|tsup|babel)\.config\.[cm]?[jt]s$/.test(lower) || lower.startsWith(".babelrc")) return "build";
    return null;
  }
  if (PACKAGING_EXTS.has(ext) || ["debian", "rpm", "installer", "pkg", "packaging"].includes(top)
    || (top === "packages" && ([".sh", ".conf", ".spec", ".service"].includes(ext) || ["control", "rules", "changelog", "postinst", "prerm", "postrm", "preinst", "copyright"].includes(lower)))) return "packaging";
  if (BUILD_NAMES.has(name) || BUILD_EXTS.has(ext) || /(webpack|rollup|vite|esbuild|tsup|babel)\.config\.[cm]?[jt]s$/.test(lower) || lower.startsWith(".babelrc")
    || (["build", "rakelib", "cmake"].includes(top) && BUILD_EXTS.has(ext))
    || (ext === ".m4" && name !== "aclocal.m4" && (depth === 0 || top === "m4"))) return "build";
  if (TEST_INFRA_NAMES.has(name) || /^(jest|vitest|playwright|cypress|wdio|mocha)\.(config|workspace)\.[\w.]+$/.test(lower) || lower.startsWith(".mocharc")) return "test_infra";
  if (SCHEMA_EXTS.has(ext) || /^(openapi|swagger)[\w.-]*\.(ya?ml|json)$/.test(lower) || lower.endsWith(".schema.json")
    || (["schema", "schemas"].includes(top) && [".json", ".yml", ".yaml"].includes(ext))) return "schema";
  const configLike = [".toml", ".yml", ".yaml", ".ini", ".cfg", ".conf", ".options", ".properties", ".tf", ".nix", ".editorconfig", ".env"].includes(ext)
    || (name.startsWith(".") && ["", ".json", ".yml", ".yaml", ".js", ".cjs"].includes(ext))
    || ([".json", ".xml"].includes(ext) && (depth <= 1 || ["config", "configs", "conf", "etc", "settings", ".github"].includes(top)));
  if (configLike && (depth <= 1 || ["config", "configs", "conf", "etc", "settings", ".github"].includes(top))) return "config";
  if (SCRIPT_EXTS.has(ext) && (depth <= 2 || ["bin", "scripts", "script", "tools", "tool", "hack", "ci"].includes(top))) return "script";
  if (ext === "" && ["bin", "scripts"].includes(top) && firstLine.startsWith("#!")) return "script";
  return null;
}

interface DetectedUnit {
  name: string;
  text: string;
  start: number;
  end: number;
  meta?: Record<string, string | boolean>;
}

function lineOfOffset(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length;
}

function yamlChildren(text: string, topKey: string): Array<{ name: string; start: number; end: number }> {
  const lines = text.split("\n");
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) { offsets.push(pos); pos += line.length + 1; }
  let topIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (new RegExp(`^${topKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:[ \\t]*(?:#.*)?$`).test(line)) { topIndex = i; break; }
  }
  if (topIndex < 0) return [];
  const bodyStartLine = topIndex + 1;
  let bodyEndLine = lines.length;
  for (let i = bodyStartLine; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() !== "" && !line.startsWith(" ") && !line.startsWith("\t") && !line.startsWith("#")) { bodyEndLine = i; break; }
  }
  let indent = 0;
  for (let i = bodyStartLine; i < bodyEndLine; i += 1) {
    const line = lines[i]!;
    if (line.trim() !== "" && !line.trimStart().startsWith("#")) { indent = line.length - line.trimStart().length; break; }
  }
  if (indent === 0) return [];
  const bodyEnd = bodyEndLine < lines.length ? offsets[bodyEndLine]! : text.length;
  const childIndent = " ".repeat(indent);
  const starts: Array<{ name: string; line: number }> = [];
  for (let i = bodyStartLine; i < bodyEndLine; i += 1) {
    const line = lines[i]!;
    if (!line.startsWith(childIndent)) continue;
    if (line.length > childIndent.length && (line[childIndent.length] === " " || line[childIndent.length] === "\t")) continue;
    const rest = line.slice(indent);
    const match = /^([A-Za-z_"'][\w."'-]*):[ \t]*(?:#.*)?$/.exec(rest);
    if (match) starts.push({ name: match[1]!.replace(/^["']|["']$/g, ""), line: i });
  }
  return starts.map((item, idx) => ({
    name: item.name,
    start: offsets[item.line]!,
    end: idx + 1 < starts.length ? offsets[starts[idx + 1]!.line]! : bodyEnd,
  }));
}

function dockerfileUnits(text: string): Array<{ name: string; start: number; end: number }> {
  const fromRe = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/gim;
  const matches: RegExpExecArray[] = [];
  let match: RegExpExecArray | null;
  while ((match = fromRe.exec(text)) !== null) matches.push(match);
  if (matches.length === 0 || (matches.length === 1 && !matches[0]![2])) return [];
  return matches.map((item, index) => ({
    name: item[2] ?? `stage_${index}`,
    start: item.index,
    end: index + 1 < matches.length ? matches[index + 1]!.index : text.length,
  }));
}

function makefileUnits(text: string): Array<{ name: string; start: number; end: number }> {
  const targetRe = /^([A-Za-z0-9][\w./-]*)\s*:(?![:=])(.*)$/;
  const units: Array<{ name: string; start: number; end: number }> = [];
  const seen = new Set<string>();
  const lines = text.split("\n");
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) {
    offsets.push(pos);
    pos += line.length + 1;
  }
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const match = targetRe.exec(line);
    if (!match
      || match[1]!.includes("%")
      || match[1]!.includes("$")
      || match[1]!.startsWith(".")
      || /^\s*[?+!]?=/.test(match[2] ?? "")) {
      i += 1;
      continue;
    }
    const name = match[1]!;
    let j = i + 1;
    while (j < lines.length && (lines[j]!.startsWith("\t")
      || (lines[j]!.trim() === "" && j + 1 < lines.length && lines[j + 1]!.startsWith("\t")))) {
      j += 1;
    }
    const end = j < lines.length ? (offsets[j] ?? pos) - 1 : text.length;
    if (!seen.has(name)) {
      seen.add(name);
      units.push({ name, start: offsets[i]!, end });
    }
    i = j;
  }
  return units;
}

function automakeWords(value: string): string[] {
  return value.replace(/\\\n/g, " ").split(/\s+/).filter((word) => word !== "");
}

function automakeProducts(text: string): Array<{ product: string; start: number; end: number }> {
  const productRe = /^[ \t]*\w+_(?:LTLIBRARIES|LIBRARIES|PROGRAMS)[ \t]*\+?=((?:[^\n]*\\\n)*[^\n]*)/gm;
  const units: Array<{ product: string; start: number; end: number }> = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = productRe.exec(text)) !== null) {
    for (const product of automakeWords(match[1] ?? "")) {
      if (product.includes("$") || seen.has(product)) continue;
      seen.add(product);
      units.push({ product, start: match.index, end: match.index + match[0].length });
    }
  }
  return units;
}

function automakeUnits(text: string): Array<{ name: string; start: number; end: number }> {
  const units: Array<{ name: string; start: number; end: number }> = [];
  const seen = new Set<string>();
  for (const item of automakeProducts(text)) {
    if (seen.has(item.product)) continue;
    seen.add(item.product);
    units.push({ name: item.product, start: item.start, end: item.end });
  }
  for (const target of makefileUnits(text)) {
    if (seen.has(target.name)) continue;
    seen.add(target.name);
    units.push(target);
  }
  return units;
}

function automakeLists(text: string): Record<string, string[]> {
  const lists: Record<string, string[]> = {};
  const listRe = /^[ \t]*(\w+)[ \t]*\+?=((?:[^\n]*\\\n)*[^\n]*)/gm;
  let match: RegExpExecArray | null;
  while ((match = listRe.exec(text)) !== null) {
    const key = match[1]!;
    (lists[key] ??= []).push(...automakeWords(match[2] ?? ""));
  }
  return lists;
}

function m4CallEnd(text: string, start: number): number {
  const open = text.indexOf("(", start);
  if (open < 0) return text.length;
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

function configureAcUnits(text: string): Array<{ name: string; start: number; end: number }> {
  const units: Array<{ name: string; start: number; end: number }> = [];
  const seen = new Set<string>();
  const argRe = /\bAC_ARG_(ENABLE|WITH)\(\s*\[?([\w.-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = argRe.exec(text)) !== null) {
    const name = `--${match[1]!.toLowerCase()}-${match[2]}`;
    if (seen.has(name)) continue;
    seen.add(name);
    units.push({ name, start: match.index, end: m4CallEnd(text, match.index) });
  }
  return units;
}

function entryPointUnits(text: string, kind: "pyproject" | "setup_cfg"): Array<{
  name: string;
  start: number;
  end: number;
  module: string;
  func: string;
  text: string;
}> {
  const lines = text.split("\n");
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) { offsets.push(pos); pos += line.length + 1; }
  const entries: Array<{ name: string; module: string; func: string; position: number }> = [];
  if (kind === "pyproject") {
    let inScripts = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const section = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
      if (section) {
        const name = section[1]!.trim();
        inScripts = name === "project.scripts" || name === "project.gui-scripts" || name === "tool.poetry.scripts";
        continue;
      }
      if (!inScripts) continue;
      const match = /^\s*([\w.-]+)\s*=\s*["']([\w.]+):([\w.]+)["']/.exec(line);
      if (match) entries.push({ name: match[1]!, module: match[2]!, func: match[3]!, position: offsets[i]! });
    }
  } else {
    let inConsole = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (/^\s*console_scripts\s*=\s*$/.test(line)) { inConsole = true; continue; }
      if (inConsole) {
        if (line.trim() !== "" && !line.startsWith(" ") && !line.startsWith("\t")) { inConsole = false; continue; }
        const match = /^\s*([\w.-]+)\s*=\s*([\w.]+):([\w.]+)/.exec(line);
        if (match) entries.push({ name: match[1]!, module: match[2]!, func: match[3]!, position: offsets[i]! });
      }
    }
  }
  return entries.map((entry) => {
    const snippet = `${entry.name} = "${entry.module}:${entry.func}"`;
    return { name: entry.name, start: entry.position, end: entry.position + snippet.length, module: entry.module, func: entry.func, text: snippet };
  });
}

function parsePackageScripts(text: string): { data: Record<string, unknown> | null; units: DetectedUnit[] } {
  let data: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    return { data: null, units: [] };
  }
  if (data === null) return { data: null, units: [] };
  const units: DetectedUnit[] = [];
  const scripts = data.scripts;
  if (typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)) {
    for (const [name, value] of Object.entries(scripts as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      const unitText = JSON.stringify({ [name]: value }).replace(/","/g, '": "').replace(/^\{"/, '{ "').replace(/"\}$/, '" }');
      const pos = text.search(new RegExp(`"${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:`));
      const start = pos >= 0 ? pos : 0;
      units.push({ name, text: unitText, start, end: start + unitText.length, meta: { script: true } });
    }
  }
  return { data, units };
}

function detectUnits(relativePath: string, text: string, cls: string): DetectedUnit[] {
  const name = baseName(relativePath);
  const lower = name.toLowerCase();
  const fromOffsets = (items: Array<{ name: string; start: number; end: number }>, trim = true): DetectedUnit[] =>
    items.map((item) => ({
      name: item.name,
      text: `${trim ? text.slice(item.start, item.end).trimEnd() : text.slice(item.start, item.end)}\n`,
      start: item.start,
      end: item.end,
    }));
  if (cls === "ci" && relativePath.startsWith(".github/workflows/")) {
    return fromOffsets(yamlChildren(text, "jobs"));
  }
  if (cls === "container" && /^(docker-)?compose[.\w-]*\.ya?ml$/.test(lower)) {
    return fromOffsets(yamlChildren(text, "services"));
  }
  if (cls === "container" && (name.startsWith("Dockerfile") || lower.endsWith(".dockerfile") || name === "Containerfile")) {
    return fromOffsets(dockerfileUnits(text));
  }
  if (lower === "makefile" || lower === "gnumakefile" || lower === "makefile" || lower.endsWith(".mk")) {
    return fromOffsets(makefileUnits(text));
  }
  if (lower.endsWith(".am")) {
    return fromOffsets(automakeUnits(text));
  }
  if (lower === "configure.ac" || lower === "configure.in") {
    return fromOffsets(configureAcUnits(text));
  }
  if (name === "package.json") {
    return parsePackageScripts(text).units;
  }
  if (name === "pyproject.toml" || name === "setup.cfg") {
    const kind = name === "pyproject.toml" ? "pyproject" : "setup_cfg";
    return entryPointUnits(text, kind).map((unit) => ({
      name: unit.name,
      text: unit.text,
      start: unit.start,
      end: unit.end,
      meta: { entry: true, module: unit.module, func: unit.func },
    }));
  }
  return [];
}

function prioritizeUnits(units: readonly DetectedUnit[], cap: number): DetectedUnit[] {
  if (units.length <= cap) return [...units];
  const priority = new Set(["all", "build", "test", "tests", "install", "lint", "release", "dev", "start", "ci", "docker", "publish", "check", "format", "deploy"]);
  const first = units.filter((unit) => priority.has(unit.name.toLowerCase()));
  const rest = units.filter((unit) => !priority.has(unit.name.toLowerCase()));
  return [...first, ...rest].slice(0, cap);
}

function shellRefs(text: string): string[] {
  const refs = new Set<string>();
  const pathRe = /(?<![\w@:/$-])((?:[\w.-]+\/)*[\w.-]+\.(?:py|sh|bash|js|mjs|cjs|ts|tsx|jsx|rb|ps1|mk|toml|yaml|yml|json|cfg|ini|java|kt|go|rs|c|cc|cpp|h|hpp|cs|php|proto|fbs))\b/g;
  for (const match of text.matchAll(pathRe)) refs.add(match[1]!);
  for (const match of text.matchAll(/\bpython[0-9.]*\s+-m\s+([A-Za-z_][\w.]*)/g)) refs.add(match[1]!.replaceAll(".", "/"));
  return [...refs];
}

export function analyzeArtifacts(
  files: readonly WikiSourceFile[],
  codeNodes: readonly WikiNode[],
  options: ArtifactOptions,
): { nodes: WikiNode[]; relationships: CallRelationship[]; index: ArtifactIndex } {
  const nodes: WikiNode[] = [];
  const relationships: CallRelationship[] = [];
  const index: ArtifactIndex = {
    token_budget: options.token_budget,
    tokens_used: 0,
    caps: {
      per_file_bytes: options.per_file_bytes,
      per_class_files: options.per_class_files,
      per_file_units: options.per_file_units,
    },
    with_prose: options.with_prose,
    classes: {},
    nodes: 0,
    edges: 0,
  };
  if (!options.enabled) return { nodes, relationships, index };
  const codeIds = new Set(codeNodes.map((node) => node.id));
  const codeById = new Map(codeNodes.map((node) => [node.id, node]));
  const codeByPath = new Map<string, WikiNode[]>();
  for (const node of codeNodes) {
    if (node.component_type === "method" || node.artifact_class) continue;
    if (node.class_name) continue;
    const list = codeByPath.get(node.relative_path) ?? [];
    list.push(node);
    codeByPath.set(node.relative_path, list);
  }
  const filePaths = new Set(files.map((file) => file.relative_path));
  const classified: Record<string, WikiSourceFile[]> = {};
  for (const file of files) {
    const cls = classifyArtifact(file.relative_path, file.content.length, options, linesOf(file.content)[0] ?? "");
    if (cls === null) continue;
    (classified[cls] ??= []).push(file);
  }
  let tokensUsed = 0;
  const loadedIds = new Set<string>();
  const loadedArtifactPaths = new Set<string>();
  const unitsByPath = new Map<string, Map<string, WikiNode>>();
  const loadedFiles: WikiSourceFile[] = [];
  for (const cls of CLASS_PRIORITY) {
    const entries = (classified[cls] ?? []).sort((a, b) => (a.relative_path.split("/").length - b.relative_path.split("/").length) || a.relative_path.localeCompare(b.relative_path));
    const selected = entries.slice(0, options.per_class_files);
    const omitted = entries.slice(options.per_class_files).map((entry) => entry.relative_path);
    const notLoaded: string[] = [];
    const classFiles: ArtifactIndex["classes"][string]["files"] = [];
    if (selected.length === 0 && omitted.length === 0) continue;
    for (const file of selected) {
      const bytes = new TextEncoder().encode(file.content);
      const truncated = bytes.length > options.per_file_bytes;
      const shown = truncated
        ? new TextDecoder().decode(bytes.subarray(0, options.per_file_bytes)) + TRUNCATION_MARKER.replaceAll("{shown}", String(options.per_file_bytes)).replaceAll("{total}", String(bytes.length))
        : file.content;
      const tokens = Math.ceil(shown.length / 4);
      if (tokensUsed + tokens > options.token_budget) {
        notLoaded.push(file.relative_path);
        continue;
      }
      tokensUsed += tokens;
      const lines = linesOf(shown);
      const fileNode = makeNode({
        relativePath: file.relative_path,
        name: baseName(file.relative_path),
        componentType: ARTIFACT_TYPE,
        nodeType: "artifact_file",
        language: "artifact",
        lines,
        startLine: 1,
        endLine: Math.max(1, lines.length),
        displayName: file.relative_path,
        artifactClass: cls,
      });
      fileNode.source_code = shown;
      nodes.push(fileNode);
      loadedIds.add(fileNode.id);
      loadedArtifactPaths.add(file.relative_path);
      loadedFiles.push({ ...file, content: shown });
      const unitMap = new Map<string, WikiNode>();
      const units = prioritizeUnits(detectUnits(file.relative_path, shown, cls), options.per_file_units);
      for (const unit of units) {
        const unitId = `${file.relative_path}::${unit.name}`;
        if (codeIds.has(unitId) || unitMap.has(unit.name) || nodeIdsHas(nodes, unitId)) continue;
        const unitNode = makeNode({
          relativePath: file.relative_path,
          name: unit.name,
          componentType: ARTIFACT_TYPE,
          nodeType: "artifact_unit",
          language: "artifact",
          lines: linesOf(unit.text),
          startLine: lineOfOffset(shown, unit.start),
          endLine: lineOfOffset(shown, Math.max(unit.start, unit.end - 1)),
          displayName: `${file.relative_path}::${unit.name}`,
          artifactClass: cls,
        });
        unitNode.id = unitId;
        unitNode.component_id = unitId;
        unitNode.source_code = unit.text;
        unitMap.set(unit.name, unitNode);
        nodes.push(unitNode);
        loadedIds.add(unitId);
      }
      unitsByPath.set(file.relative_path, unitMap);
      classFiles.push({
        path: file.relative_path,
        bytes: bytes.length,
        truncated,
        loaded: true,
        units: [...unitMap.keys()].sort(),
      });
    }
    index.classes[cls] = { files: classFiles, omitted_by_class_cap: omitted, not_loaded_budget: notLoaded };
  }

  const artifactUnitNames = new Map<string, Set<string>>();
  for (const [rel, map] of unitsByPath) artifactUnitNames.set(rel, new Set(map.keys()));
  const normalize = (path: string): string => {
    const parts: string[] = [];
    for (const part of path.replaceAll("\\", "/").split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") { parts.pop(); continue; }
      parts.push(part);
    }
    return parts.join("/");
  };
  const resolveModule = (module: string, func?: string): string[] => {
    const clean = module.trim();
    if (clean === "" || !/^[A-Za-z_][\w.]*$/.test(clean)) return [];
    const modPath = clean.replaceAll(".", "/");
    const candidates = [`${modPath}.py`, `${modPath}/__init__.py`, `src/${modPath}.py`, `${modPath}/__main__.py`];
    if (func) {
      for (const candidate of candidates) {
        const id = `${candidate}::${func}`;
        if (codeById.has(id)) return [id];
      }
    }
    for (const candidate of candidates) {
      if (codeByPath.has(candidate)) return (codeByPath.get(candidate) ?? []).slice(0, 10).map((node) => node.id);
    }
    return [];
  };
  const resolvePath = (rawRef: string, baseDir: string): string[] => {
    const ref = rawRef.trim().replace(/^["'`]+|["'`]+$/g, "");
    if (ref === "" || /[*?$[\]{}<>|]/.test(ref) || ref.startsWith("http://") || ref.startsWith("https://") || ref.startsWith("/") || ref.startsWith("..") || ref.startsWith("~") || ref.includes("://")) return [];
    const stripped = ref.replace(/^\.\//, "");
    const joined = baseDir === "" ? stripped : `${baseDir}/${stripped}`;
    const cand = normalize(joined);
    if (cand === "" || cand === "." || cand.startsWith("../")) return [];
    if (codeByPath.has(cand)) return (codeByPath.get(cand) ?? []).slice(0, 10).map((node) => node.id);
    if (loadedArtifactPaths.has(cand)) return [artifactFileNodeId(cand)];
    const parts = cand.split("/");
    if (parts.length >= 2) {
      const tail = parts.slice(-2).join("/");
      const stemTail = tail.replace(/\.(?:js|mjs|cjs)$/, "");
      const hits = [...codeByPath.keys()].filter((path) =>
        path === tail || path.endsWith(`/${tail}`)
        || path.replace(/\.(?:ts|tsx)$/, "").endsWith(`/${stemTail}`));
      if (hits.length === 1) return (codeByPath.get(hits[0]!) ?? []).slice(0, 10).map((node) => node.id);
    }
    return [];
  };
  const npmReserved = new Set(["install", "ci", "test", "run", "publish", "pack", "audit", "cache", "init", "add", "remove", "update", "upgrade", "exec", "link", "login", "version", "--frozen-lockfile", "-g", "--global"]);
  const refsFromShellText = (text: string, baseDir: string): Set<string> => {
    const found = new Set<string>();
    for (const ref of shellRefs(text)) for (const id of resolvePath(ref, baseDir)) found.add(id);
    for (const match of text.matchAll(/\bpython[0-9.]*\s+-m\s+([A-Za-z_][\w.]*)/g)) {
      for (const id of resolveModule(match[1]!)) found.add(id);
    }
    for (const match of text.matchAll(/(?<![\w-])make\s+(?:-[\w-]+\s+)*([A-Za-z0-9][\w./-]*)/g)) {
      const target = match[1]!;
      for (const mk of ["Makefile", "GNUmakefile", "makefile"]) {
        const mkPath = normalize(baseDir === "" ? mk : `${baseDir}/${mk}`);
        if (artifactUnitNames.get(mkPath)?.has(target)) found.add(`${mkPath}::${target}`);
      }
    }
    for (const match of text.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([A-Za-z_][\w:.-]*)/g)) {
      const script = match[1]!;
      if (npmReserved.has(script)) continue;
      const pjPath = normalize(baseDir === "" ? "package.json" : `${baseDir}/package.json`);
      if (artifactUnitNames.get(pjPath)?.has(script)) found.add(`${pjPath}::${script}`);
    }
    for (const match of text.matchAll(/docker\s+(?:buildx\s+)?build\b[^\n]*?(?:-f|--file)[=\s]+(\S+)/g)) {
      for (const id of resolvePath(match[1]!, baseDir)) found.add(id);
    }
    return found;
  };
  const edges = new Set<string>();
  const known = (id: string): boolean => loadedIds.has(id) || codeIds.has(id);
  const addEdges = (caller: string, callees: Iterable<string>): void => {
    for (const callee of callees) {
      if (!callee || callee === caller || !known(callee)) continue;
      edges.add(`${caller}\u0000${callee}`);
    }
  };
  const addRuleEdges = (rel: string, text: string, baseDir: string, fileId: string): void => {
    for (const unit of makefileUnits(text)) {
      const recipe = text.slice(unit.start, unit.end);
      const refs = refsFromShellText(recipe, baseDir);
      const header = recipe.split("\n", 1)[0] ?? "";
      if (header.includes(":")) {
        for (const prereq of header.split(":", 2)[1]!.split(/\s+/)) {
          if (prereq === "") continue;
          if (artifactUnitNames.get(rel)?.has(prereq)) refs.add(`${rel}::${prereq}`);
          else for (const id of resolvePath(prereq, baseDir)) refs.add(id);
        }
      }
      const caller = artifactUnitNames.get(rel)?.has(unit.name) ? `${rel}::${unit.name}` : fileId;
      addEdges(caller, refs);
    }
  };
  const baseNameOf = (rel: string): string => {
    const idx = rel.lastIndexOf("/");
    return idx < 0 ? rel : rel.slice(idx + 1);
  };

  for (const file of loadedFiles) {
    const rel = file.relative_path;
    const name = baseNameOf(rel);
    const lower = name.toLowerCase();
    const fileId = artifactFileNodeId(rel);
    const baseDir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    const cls = classifyArtifact(rel, file.content.length, options, linesOf(file.content)[0] ?? "") ?? "";
    for (const unitName of artifactUnitNames.get(rel) ?? []) addEdges(fileId, [`${rel}::${unitName}`]);
    const callerForUnit = (uname: string | null | undefined, fallback: string): string =>
      uname && artifactUnitNames.get(rel)?.has(uname) ? `${rel}::${uname}` : fallback;

    if (cls === "ci" && rel.startsWith(".github/workflows/")) {
      for (const child of yamlChildren(file.content, "jobs")) {
        const jobText = file.content.slice(child.start, child.end);
        const refs = new Set<string>();
        for (const match of jobText.matchAll(/uses:\s*\.\/(\S+)/g)) {
          for (const action of ["action.yml", "action.yaml"]) {
            for (const id of resolvePath(`${match[1]!}/${action}`, "")) refs.add(id);
          }
        }
        const wd = /working-directory:\s*(\S+)/.exec(jobText)?.[1]?.replace(/^["']|["']$/g, "") ?? "";
        const jobBase = normalize(wd) === "." ? "" : normalize(wd);
        for (const id of refsFromShellText(jobText, jobBase)) refs.add(id);
        addEdges(callerForUnit(child.name, fileId), refs);
      }
    } else if (cls === "container" && /^(docker-)?compose[.\w-]*\.ya?ml$/.test(lower)) {
      for (const child of yamlChildren(file.content, "services")) {
        const svc = file.content.slice(child.start, child.end);
        const refs = new Set<string>();
        const ctx = /^\s+context:\s*(\S+)/m.exec(svc)?.[1];
        const dfile = /^\s+dockerfile:\s*(\S+)/m.exec(svc)?.[1];
        const buildStr = /^\s+build:\s*(\S+)\s*$/m.exec(svc)?.[1];
        const context = (ctx ?? buildStr ?? "").replace(/^["']|["']$/g, "");
        const dockerfile = (dfile ?? "Dockerfile").replace(/^["']|["']$/g, "");
        if (ctx || buildStr || dfile) {
          for (const id of resolvePath(`${context}/${dockerfile}`, baseDir)) refs.add(id);
        }
        addEdges(callerForUnit(child.name, fileId), refs);
      }
    } else if (cls === "container" && (name.startsWith("Dockerfile") || lower.endsWith(".dockerfile") || name === "Containerfile")) {
      const units = dockerfileUnits(file.content);
      const stages = units.length > 0 ? units : [{ name: "", start: 0, end: file.content.length }];
      for (const stage of stages) {
        const stageText = file.content.slice(stage.start, stage.end);
        const refs = new Set<string>();
        const caller = stage.name === "" ? fileId : callerForUnit(stage.name, fileId);
        for (const match of stageText.matchAll(/^(?:COPY|ADD)\s+(.*)$/gim)) {
          const line = match[0];
          const from = /--from=(\S+)/.exec(line);
          if (from) {
            const alias = from[1]!;
            if (artifactUnitNames.get(rel)?.has(alias)) refs.add(`${rel}::${alias}`);
            else if (from[1]) refs.add(`${rel}::${from[1]}`);
            continue;
          }
          const args = match[1]!.split(/\s+/).filter((arg) => arg !== "" && !arg.startsWith("--"));
          for (const arg of args.slice(0, -1)) {
            for (const id of resolvePath(arg, baseDir)) refs.add(id);
          }
        }
        for (const match of stageText.matchAll(/^(?:ENTRYPOINT|CMD|RUN)\s+(.*)$/gim)) {
          for (const id of refsFromShellText(match[1]!, baseDir)) refs.add(id);
        }
        addEdges(caller, refs);
      }
    } else if (lower === "makefile" || lower === "gnumakefile" || lower === "makefile" || lower.endsWith(".mk")) {
      for (const match of file.content.matchAll(/^(?:-?include|sinclude)\s+(\S+)/gm)) {
        addEdges(fileId, resolvePath(match[1]!, baseDir));
      }
      addRuleEdges(rel, file.content, baseDir, fileId);
    } else if (lower.endsWith(".am")) {
      const lists = automakeLists(file.content);
      for (const match of file.content.matchAll(/^include\s+(\S+)/gm)) {
        addEdges(fileId, resolvePath(match[1]!, baseDir));
      }
      for (const sub of [...(lists.SUBDIRS ?? []), ...(lists.DIST_SUBDIRS ?? [])]) {
        if (sub !== ".") addEdges(fileId, resolvePath(`${sub}/Makefile.am`, baseDir));
      }
      const products = new Map<string, string>();
      for (const product of automakeProducts(file.content)) {
        if (artifactUnitNames.get(rel)?.has(product.product)) {
          products.set(product.product.replace(/[^A-Za-z0-9@]/g, "_"), product.product);
        }
      }
      for (const [variable, words] of Object.entries(lists)) {
        const lastUnderscore = variable.lastIndexOf("_");
        const prefix = lastUnderscore < 0 ? "" : variable.slice(0, lastUnderscore);
        const primary = lastUnderscore < 0 ? "" : variable.slice(lastUnderscore + 1);
        if (primary !== "SOURCES" && primary !== "HEADERS") continue;
        const product = products.get(prefix.replace(/^nodist_/, "").replace(/^dist_/, ""));
        const caller = product ? `${rel}::${product}` : fileId;
        for (const word of words) addEdges(caller, resolvePath(word, baseDir));
      }
      addRuleEdges(rel, file.content, baseDir, fileId);
    } else if (lower === "configure.ac" || lower === "configure.in") {
      for (const match of file.content.matchAll(/\bAC_CONFIG_FILES\(\s*\[?([^\])]*)/g)) {
        for (const output of (match[1] ?? "").split(/\s+/).filter(Boolean)) {
          const clean = output.split(":", 1)[0]!;
          for (const candidate of [`${clean}.am`, `${clean}.in`, clean]) {
            const refs = resolvePath(candidate, baseDir);
            if (refs.length > 0) { addEdges(fileId, refs); break; }
          }
        }
      }
      for (const match of file.content.matchAll(/\b(?:m4_include|m4_sinclude|AC_CONFIG_SRCDIR)\(\s*\[?([^\])\s]+)/g)) {
        addEdges(fileId, resolvePath(match[1]!, baseDir));
      }
    } else if (name === "package.json") {
      const parsed = parsePackageScripts(file.content);
      const data = parsed.data;
      if (data) {
        const refs = new Set<string>();
        for (const key of ["main", "module", "types", "browser"]) {
          if (typeof data[key] === "string") for (const id of resolvePath(data[key] as string, baseDir)) refs.add(id);
        }
        const bin = data.bin;
        const binaries = typeof bin === "string" ? [bin] : (typeof bin === "object" && bin !== null ? Object.values(bin as Record<string, unknown>).filter((v): v is string => typeof v === "string") : []);
        for (const value of binaries) for (const id of resolvePath(value, baseDir)) refs.add(id);
        const walkExports = (value: unknown, dir: string): void => {
          if (typeof value === "string") { for (const id of resolvePath(value, dir)) refs.add(id); }
          else if (Array.isArray(value)) for (const item of value) walkExports(item, dir);
          else if (typeof value === "object" && value !== null) for (const item of Object.values(value as Record<string, unknown>)) walkExports(item, dir);
        };
        walkExports(data.exports, baseDir);
        addEdges(fileId, refs);
        const scripts = data.scripts;
        if (typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)) {
          for (const [scriptName, value] of Object.entries(scripts as Record<string, unknown>)) {
            if (typeof value !== "string") continue;
            addEdges(callerForUnit(scriptName, fileId), refsFromShellText(value, baseDir));
          }
        }
      }
    } else if (name === "pyproject.toml" || name === "setup.cfg") {
      const kind = name === "pyproject.toml" ? "pyproject" : "setup_cfg";
      for (const entry of entryPointUnits(file.content, kind)) {
        addEdges(callerForUnit(entry.name, fileId), resolveModule(entry.module, entry.func));
      }
    } else if (cls === "script" || cls === "ci" || cls === "packaging" || cls === "test_infra") {
      addEdges(fileId, refsFromShellText(file.content, baseDir));
    }
  }

  for (const key of [...edges].sort()) {
    const [caller, callee] = key.split("\u0000");
    if (caller !== undefined && callee !== undefined) {
      relationships.push({ caller, callee, is_resolved: true });
    }
  }
  index.tokens_used = tokensUsed;
  index.nodes = nodes.length;
  index.edges = relationships.length;
  void filePaths;
  return { nodes, relationships, index };
}

function nodeIdsHas(nodes: readonly WikiNode[], id: string): boolean {
  return nodes.some((node) => node.id === id);
}

export function buildArtifactIndex(components: readonly WikiNode[]): Record<string, unknown> {
  const classes: Record<string, Array<{ path: string; id: string; size: number; truncated: boolean; units: string[] }>> = {};
  for (const node of components) {
    if (node.component_type !== ARTIFACT_TYPE || node.node_type !== "artifact_file") continue;
    const cls = node.artifact_class ?? "config";
    const units = components.filter((candidate) => candidate.component_type === ARTIFACT_TYPE && candidate.node_type === "artifact_unit" && candidate.relative_path === node.relative_path).map((candidate) => candidate.name).sort();
    (classes[cls] ??= []).push({
      path: node.relative_path,
      id: node.id,
      size: new TextEncoder().encode(node.source_code ?? "").length,
      truncated: (node.source_code ?? "").includes("[truncated "),
      units,
    });
  }
  return { classes, nodes: components.length };
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const UNIT_LABELS: Record<string, string> = { ci: "jobs", container: "stages/services", build: "targets", manifest: "scripts/entry points" };

export function renderArtifactIndex(components: Readonly<Record<string, WikiNode>>, maxFilesPerClass = 40): string {
  const filesByClass = new Map<string, Array<{ path: string; node: WikiNode; units: string[] }>>();
  for (const node of Object.values(components)) {
    if (node.component_type !== ARTIFACT_TYPE || node.node_type !== "artifact_file") continue;
    const cls = node.artifact_class ?? "config";
    const units = Object.values(components)
      .filter((candidate) => candidate.component_type === ARTIFACT_TYPE && candidate.node_type === "artifact_unit" && candidate.relative_path === node.relative_path)
      .map((candidate) => candidate.name)
      .sort();
    const list = filesByClass.get(cls) ?? [];
    list.push({ path: node.relative_path, node, units });
    filesByClass.set(cls, list);
  }
  if (filesByClass.size === 0) return "";
  const lines = [
    "<REPOSITORY_ARTIFACTS>",
    "Build, CI, container, packaging, manifest, config, schema and script files in this repository, grouped by class. Component ids are `<path>::<name>`; read a file with `str_replace_editor view` (working_dir=`repo`).",
  ];
  for (const cls of CLASS_PRIORITY) {
    const entries = filesByClass.get(cls);
    if (!entries) continue;
    entries.sort((a, b) => a.path.localeCompare(b.path));
    const truncated = entries.filter((entry) => (entry.node.source_code ?? "").includes("[codewiki: truncated")).length;
    lines.push(`## ${cls} (${entries.length} files)${truncated ? ` [${truncated} truncated]` : ""}`);
    for (const entry of entries.slice(0, maxFilesPerClass)) {
      let line = `- ${entry.path} (${humanSize(new TextEncoder().encode(entry.node.source_code ?? "").length)})`;
      if (entry.units.length > 0) {
        const label = UNIT_LABELS[cls] ?? "units";
        const shown = entry.units.slice(0, 8);
        const more = entry.units.length - shown.length;
        line += ` - ${label}: ${shown.join(", ")}${more > 0 ? `, +${more} more` : ""}`;
      }
      lines.push(line);
    }
    if (entries.length > maxFilesPerClass) lines.push(`- ... ${entries.length - maxFilesPerClass} more ${cls} files`);
  }
  lines.push("</REPOSITORY_ARTIFACTS>");
  return lines.join("\n");
}

export function ensureArtifactModule(
  tree: import("./types.js").ModuleTree,
  leafNodes: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  minTokens = 1000,
): import("./types.js").ModuleTree {
  if (Object.keys(tree).length === 0) return tree;
  const artifactLeaves = leafNodes.filter((id) => components[id]?.component_type === ARTIFACT_TYPE);
  if (artifactLeaves.length === 0) return tree;
  const assigned = new Set<string>();
  const walk = (nodes: import("./types.js").ModuleTree): void => {
    for (const node of Object.values(nodes)) {
      for (const id of node.components ?? []) assigned.add(id);
      if (node.children) walk(node.children);
    }
  };
  walk(tree);
  const share = 1 - artifactLeaves.filter((id) => !assigned.has(id)).length / artifactLeaves.length;
  if (share >= 0.8 || artifactLeaves.every((id) => assigned.has(id))) return tree;

  const classPriority = ["manifest", "build", "container", "ci", "packaging", "test_infra", "schema", "config", "script", "prose"];
  const rank = (id: string): number => {
    const cls = components[id]?.artifact_class ?? "config";
    const idx = classPriority.indexOf(cls);
    return idx < 0 ? classPriority.length : idx;
  };
  let unassigned = artifactLeaves.filter((id) => !assigned.has(id)).sort((a, b) => {
    return rank(a) - rank(b)
      || (components[a]?.relative_path ?? "").localeCompare(components[b]?.relative_path ?? "")
      || a.localeCompare(b);
  });

  interface LeafEntry {
    key: string;
    node: import("./types.js").ModuleNode;
    ancestors: Array<import("./types.js").ModuleNode>;
    files: Set<string>;
  }
  const leaves: LeafEntry[] = [];
  const collect = (level: import("./types.js").ModuleTree, parents: Array<import("./types.js").ModuleNode>, currentPrefix: string): void => {
    for (const [name, info] of Object.entries(level)) {
      const key = currentPrefix === "" ? name : `${currentPrefix}/${name}`;
      if (info.children && Object.keys(info.children).length > 0) {
        collect(info.children, [...parents, info], key);
      } else {
        leaves.push({ key, node: info, ancestors: parents, files: new Set(componentFiles(info.components ?? [], components)) });
      }
    }
  };
  collect(tree, [], "");
  const byFile = new Map<string, LeafEntry>();
  for (const leaf of leaves) for (const file of leaf.files) byFile.set(file, leaf);
  const attach = (leaf: LeafEntry, ids: readonly string[]): void => {
    for (const info of [...leaf.ancestors, leaf.node]) {
      info.components = [...new Set([...(info.components ?? []), ...ids])].sort();
      info.path = commonDirectory([...componentFiles(info.components, components)].sort());
    }
    for (const id of ids) leaf.files.add(components[id]?.relative_path ?? "");
  };
  const remaining: string[] = [];
  for (const cid of unassigned) {
    const owner = byFile.get(components[cid]?.relative_path ?? "");
    if (owner) attach(owner, [cid]);
    else remaining.push(cid);
  }
  unassigned = remaining;
  if (unassigned.length === 0) return tree;

  const files = componentFiles(unassigned, components);
  const tokens = getModuleTokenCount(components, files);
  if (tokens < minTokens) {
    const sizes = fileTokenCounts(components);
    const loads: Record<string, number> = {};
    for (const leaf of leaves) loads[leaf.key] = [...leaf.files].reduce((sum, file) => sum + (sizes.get(file) ?? 0), 0);
    const scopes: Record<string, ReadonlySet<string>> = {};
    for (const leaf of leaves) scopes[leaf.key] = leaf.files;
    const targetKey = nearestModule(files, scopes, loads);
    const target = leaves.find((leaf) => leaf.key === targetKey);
    if (target) attach(target, unassigned);
    return tree;
  }
  const name = resolveUniqueName(ARTIFACT_MODULE_NAME, null, collectModuleTreeNames(tree));
  tree[name] = {
    path: commonDirectory([...files].sort()) || ".",
    components: [...unassigned],
    children: {},
  };
  return tree;
}
