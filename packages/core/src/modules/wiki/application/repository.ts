import type { FileStore } from "../../../kernel/files.js";
import { isAbsolutePath, dirnamePath, joinPath, relativePosixPath, resolvePath } from "../../../kernel/paths.js";
import type { WikiNode, WikiOptions, WikiSourceFile } from "../domain/types.js";
import { analyzeArtifacts } from "../domain/artifacts.js";
import { analyzeSourceFiles, languageForPath } from "../domain/analyzers/languages.js";
import { buildGraphFromComponents, getLeafNodes, validateModuleFileCoverage } from "../domain/graph.js";

const DEFAULT_DIR_IGNORES = new Set([
  ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", "dist", "build",
  ".next", ".nuxt", ".cache", ".idea", ".vscode", "coverage", ".pytest_cache", ".mypy_cache",
  ".ruff_cache", ".tox", "target", "vendor", "Pods", ".gradle", "out",
]);
const DEFAULT_FILE_IGNORES = new Set([
  ".DS_Store", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "Cargo.lock",
  "go.sum", "Gemfile.lock", "composer.lock", "uv.lock", "bun.lock", "bun.lockb", "flake.lock",
  "pdm.lock", "npm-shrinkwrap.json",
]);
const SKIP_SOURCE_DIRS = new Set(["tests", "test", "Tests", "Test", "examples", "Examples", "fixtures", "fixture", "testdata", "test_data", "__snapshots__"]);

function normalizePattern(pattern: string): string {
  return pattern.trim().replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

function matchesPattern(relativePath: string, name: string, patterns: readonly string[]): boolean {
  for (const raw of patterns) {
    const pattern = raw.trim();
    if (pattern === "" || pattern.startsWith("#") || pattern.startsWith("!")) continue;
    const normalized = normalizePattern(pattern);
    if (normalized === "") continue;
    if (normalized.includes("*")) {
      const re = new RegExp(`^${normalized.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
      if (re.test(relativePath) || re.test(name)) return true;
    } else if (relativePath === normalized || relativePath.startsWith(`${normalized}/`) || name === normalized || relativePath.split("/").includes(normalized)) {
      return true;
    }
  }
  return false;
}

function matchesIncludes(relativePath: string, name: string, includes: readonly string[]): boolean {
  if (includes.length === 0) return true;
  return includes.some((raw) => {
    const pattern = raw.trim();
    if (pattern === "") return false;
    const normalized = normalizePattern(pattern);
    if (normalized.includes("*")) {
      const re = new RegExp(`^${normalized.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
      return re.test(relativePath) || re.test(name);
    }
    return relativePath === normalized || name === normalized || relativePath.endsWith(`.${normalized.replace(/^\./, "")}`);
  });
}

interface IgnoreRule {
  baseDir: string; // relative to the enclosing git root ('' for root)
  pattern: string;
  negated: boolean;
  dirOnly: boolean;
  hasSlash: boolean;
  regex: RegExp;
}

function globToRegExp(pattern: string): RegExp {
  let output = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        i += 1;
        if (pattern[i + 1] === "/") {
          i += 1;
          output += "(?:.*/)?";
        } else {
          output += ".*";
        }
      } else {
        output += "[^/]*";
      }
    } else if (ch === "?") {
      output += "[^/]";
    } else if (ch === "[") {
      const end = pattern.indexOf("]", i + 1);
      if (end >= 0) {
        const body = pattern.slice(i + 1, end).replace(/^!/, "^");
        output += `[${body}]`;
        i = end;
      } else {
        output += "\\[";
      }
    } else {
      output += ch.replace(/[.+^${}()|\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${output}$`);
}

function parseIgnoreLine(rawLine: string, baseDir: string): IgnoreRule | null {
  let line = rawLine.replace(/\r$/, "");
  if (line === "" || line.startsWith("#")) return null;
  // Unescaped trailing spaces are ignored.
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) {
    if (end >= 2 && line[end - 2] === "\\") break;
    end -= 1;
  }
  line = line.slice(0, end);
  if (line === "") return null;
  let negated = false;
  if (line.startsWith("!")) {
    negated = true;
    line = line.slice(1);
  } else if (line.startsWith("\\!") || line.startsWith("\\#")) {
    line = line.slice(1);
  }
  if (line === "") return null;
  let anchored = false;
  if (line.startsWith("/")) {
    anchored = true;
    line = line.slice(1);
  }
  let dirOnly = false;
  if (line.endsWith("/")) {
    dirOnly = true;
    line = line.replace(/\/+$/, "");
  }
  if (line === "") return null;
  const hasSlash = anchored || line.includes("/");
  const regexPattern = anchored ? line : (hasSlash ? line : line);
  return {
    baseDir,
    pattern: regexPattern,
    negated,
    dirOnly,
    hasSlash,
    regex: globToRegExp(regexPattern),
  };
}

function parseIgnoreText(text: string, baseDir: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const line of text.split(/\r?\n/)) {
    const rule = parseIgnoreLine(line, baseDir);
    if (rule) rules.push(rule);
  }
  return rules;
}

function ruleMatchesPath(rule: IgnoreRule, subPath: string): boolean {
  if (subPath === "") return false;
  const segments = subPath.split("/");
  if (rule.dirOnly) {
    for (let i = 1; i <= segments.length; i += 1) {
      const prefix = segments.slice(0, i).join("/");
      if (rule.hasSlash) {
        if (rule.regex.test(prefix)) return true;
      } else if (rule.regex.test(segments[i - 1]!)) {
        return true;
      }
    }
    return false;
  }
  if (rule.hasSlash) {
    if (rule.regex.test(subPath)) return true;
    // A pattern matching a directory also ignores its contents.
    for (let i = 1; i < segments.length; i += 1) {
      if (rule.regex.test(segments.slice(0, i).join("/"))) return true;
    }
    return false;
  }
  return segments.some((segment) => rule.regex.test(segment));
}

function evaluateIgnoreRules(rules: readonly IgnoreRule[], scopePath: string): boolean {
  let ignored = false;
  for (const rule of rules) {
    let subPath: string;
    if (rule.baseDir === "") subPath = scopePath;
    else if (scopePath === rule.baseDir) subPath = "";
    else if (scopePath.startsWith(`${rule.baseDir}/`)) subPath = scopePath.slice(rule.baseDir.length + 1);
    else continue;
    if (subPath === "") continue;
    if (ruleMatchesPath(rule, subPath)) ignored = !rule.negated;
  }
  return ignored;
}

function parseGitConfigPath(value: string): string | null {
  const escapes: Record<string, string> = { n: "\n", t: "\t", b: "\b", '"': '"', "\\": "\\" };
  const result: string[] = [];
  let quoted = false;
  let escaped = false;
  let end = 0;
  for (const ch of value) {
    if (escaped) {
      const decoded = escapes[ch];
      if (decoded === undefined) return null;
      result.push(decoded);
      end = result.length;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if ((ch === "#" || ch === ";") && !quoted) {
      break;
    } else {
      result.push(ch);
      if (quoted || !/\s/.test(ch)) end = result.length;
    }
  }
  if (quoted || escaped) return null;
  return result.slice(0, end).join("");
}

/** Parse `.gitmodules` paths; any syntax/quoting error invalidates the file. */
function parseGitmodulesPaths(text: string): string[] {
  const paths: string[] = [];
  let inSubmodule = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (line.startsWith("[")) {
      if (!line.endsWith("]")) return [];
      const header = /^\[\s*([^\s"]+)(?:\s+"[^"]*")?\s*\]$/.exec(line);
      if (!header) return [];
      inSubmodule = header[1]!.toLowerCase() === "submodule";
      continue;
    }
    if (!inSubmodule) continue;
    const match = /^path\s*=\s*(.*)$/i.exec(line);
    if (match) {
      const parsed = parseGitConfigPath(match[1] ?? "");
      if (parsed === null) return [];
      if (parsed !== "") paths.push(parsed);
    }
  }
  return paths;
}

function parseGitIndexPaths(bytes: Uint8Array): string[] {
  if (bytes.length < 12) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (magic !== "DIRC") return [];
  const version = view.getUint32(4);
  if (version < 2 || version > 3) return [];
  const count = view.getUint32(8);
  const decoder = new TextDecoder();
  const paths: string[] = [];
  let offset = 12;
  for (let entry = 0; entry < count && offset + 62 <= bytes.length; entry += 1) {
    const flagsHigh = bytes[offset + 60]!;
    const flagsLow = bytes[offset + 61]!;
    const flags = (flagsHigh << 8) | flagsLow;
    const extended = (flags & 0x4000) !== 0;
    let nameLength = flags & 0x0fff;
    let nameStart = offset + 62 + (extended ? 2 : 0);
    if (nameStart > bytes.length) break;
    if (nameLength === 0x0fff) {
      let end = nameStart;
      while (end < bytes.length && bytes[end] !== 0) end += 1;
      paths.push(decoder.decode(bytes.subarray(nameStart, end)));
      offset = end + 1;
    } else {
      const end = Math.min(bytes.length, nameStart + nameLength);
      paths.push(decoder.decode(bytes.subarray(nameStart, end)));
      nameStart = end;
      const entryLength = nameStart - offset;
      offset += Math.ceil(entryLength / 8) * 8;
    }
  }
  return paths;
}

async function pathHasGit(files: FileStore, dir: string, cache: Map<string, boolean>): Promise<boolean> {
  const cached = cache.get(dir);
  if (cached !== undefined) return cached;
  let exists = false;
  try {
    await files.stat(joinPath(dir, ".git"));
    exists = true;
  } catch { exists = false; }
  cache.set(dir, exists);
  return exists;
}

async function readTrackedPaths(files: FileStore, dir: string): Promise<Set<string>> {
  const result = new Set<string>();
  let gitDir = joinPath(dir, ".git");
  try {
    const stat = await files.stat(gitDir);
    if (!stat.isDirectory) {
      if (!stat.isFile) return result;
      const content = await files.readText(gitDir);
      const match = /^gitdir:\s*(.+)$/m.exec(content);
      if (!match) return result;
      const raw = match[1]!.trim();
      gitDir = isAbsolutePath(raw) ? resolvePath(raw) : resolvePath(dir, raw);
    }
    if (!files.readBytes) return result;
    const bytes = await files.readBytes(joinPath(gitDir, "index"));
    for (const path of parseGitIndexPaths(bytes)) result.add(path);
  } catch {
    return result;
  }
  return result;
}

interface SubmoduleResolver {
  declared: Map<string, Set<string>>;
  gitCache: Map<string, boolean>;
  files: FileStore;
  rootOwner: string;
}

async function nearestGitOwner(resolver: SubmoduleResolver, dir: string): Promise<string> {
  let current = dirnamePath(dir);
  for (;;) {
    if (await pathHasGit(resolver.files, current, resolver.gitCache)) return current;
    const parent = dirnamePath(current);
    if (parent === current) return resolver.rootOwner;
    current = parent;
  }
}

async function declaredSubmodules(resolver: SubmoduleResolver, owner: string): Promise<Set<string>> {
  const cached = resolver.declared.get(owner);
  if (cached) return cached;
  const result = new Set<string>();
  const configPath = joinPath(owner, ".gitmodules");
  try {
    const text = await resolver.files.readText(configPath);
    for (const rawPath of parseGitmodulesPaths(text)) {
      if (isAbsolutePath(rawPath)) continue;
      const target = resolvePath(owner, rawPath);
      const rel = relativePosixPath(owner, target);
      if (rel === "" || rel === "." || rel === ".." || rel.startsWith("../") || isAbsolutePath(rel)) continue;
      result.add(target);
    }
  } catch {
    // missing/unreadable/malformed declarations exempt nothing
  }
  resolver.declared.set(owner, result);
  return result;
}

async function shouldSkipNestedCheckout(resolver: SubmoduleResolver, dir: string): Promise<boolean> {
  const owner = await nearestGitOwner(resolver, dir);
  const declared = await declaredSubmodules(resolver, owner);
  return !declared.has(resolvePath(dir));
}

function isSkippedLanguageSource(language: string, relativePath: string): boolean {
  const parts = relativePath.split("/");
  const dirs = parts.slice(0, -1);
  if (language === "go") return relativePath.endsWith("_test.go") || dirs.includes("vendor");
  if (language === "zig") return dirs.some((part) => ["zig-cache", ".zig-cache", "zig-out"].includes(part));
  if (language === "lean") return dirs.some((part) => [".lake", "lake-packages"].includes(part));
  if (language === "dart") return /\.(?:g|freezed|gr|mocks|gen|pb|pbenum|pbjson|pbgrpc|chopper)\.dart$/.test(relativePath);
  if (language === "php") {
    if ([".blade.php", ".phtml", ".twig.php"].some((suffix) => relativePath.endsWith(suffix))) return true;
    return dirs.some((part, index) => part === "views" || part === "templates" || (part === "views" && dirs[index - 1] === "resources")) || relativePath.includes("/resources/views/");
  }
  return false;
}

export interface CollectedRepository {
  files: WikiSourceFile[];
  allFiles: WikiSourceFile[];
  allPaths: string[];
  fileTree: import("../domain/types.js").FileTreeEntry;
  gitRoot: string;
}

export async function collectRepository(
  files: FileStore,
  gitRoot: string,
  options: Pick<WikiOptions, "include" | "exclude" | "use_gitignore" | "artifact_exclude" | "artifacts_enabled">,
): Promise<CollectedRepository> {
  const root = resolvePath(gitRoot);
  const include = options.include ?? [];
  const exclude = options.exclude ?? [];
  const artifactExclude = options.artifact_exclude ?? [];
  const useGitignore = options.use_gitignore !== false;
  const gitCache = new Map<string, boolean>();

  // Locate the enclosing Git root (so monorepo subdirectories honor parent rules/index).
  let enclosingGitRoot: string | undefined;
  {
    let current = root;
    for (;;) {
      if (await pathHasGit(files, current, gitCache)) { enclosingGitRoot = current; break; }
      const parent = dirnamePath(current);
      if (parent === current) break;
      current = parent;
    }
  }
  const trackingRoot = enclosingGitRoot ?? root;
  const rootPrefix = enclosingGitRoot !== undefined && enclosingGitRoot !== root
    ? relativePosixPath(enclosingGitRoot, root)
    : "";
  const prefix = rootPrefix === "." ? "" : rootPrefix;
  const trackedRootRelative = new Set<string>();
  if (useGitignore) {
    for (const path of await readTrackedPaths(files, trackingRoot)) {
      if (prefix === "") trackedRootRelative.add(path);
      else if (path.startsWith(`${prefix}/`)) trackedRootRelative.add(path.slice(prefix.length + 1));
    }
  }
  const resolver: SubmoduleResolver = {
    declared: new Map(),
    gitCache,
    files,
    rootOwner: trackingRoot,
  };
  const ancestorRules: IgnoreRule[] = [];
  if (useGitignore && enclosingGitRoot !== undefined && prefix !== "") {
    // Read `.gitignore` files from the git root down to root's parent.
    const parts = prefix.split("/");
    let dir = enclosingGitRoot;
    for (let i = 0; i < parts.length; i += 1) {
      const baseDir = i === 0 ? "" : parts.slice(0, i).join("/");
      try {
        if (await files.isFile(joinPath(dir, ".gitignore"))) {
          ancestorRules.push(...parseIgnoreText(await files.readText(joinPath(dir, ".gitignore")), baseDir));
        }
      } catch { /* unreadable */ }
      dir = joinPath(dir, parts[i]!);
    }
  }

  const included: WikiSourceFile[] = [];
  const allFiles: WikiSourceFile[] = [];
  const allPaths: string[] = [];
  const baseRules = [...ancestorRules];

  const readLocalRules = async (relativeDir: string): Promise<IgnoreRule[]> => {
    if (!useGitignore) return [];
    const absoluteDir = relativeDir === "" ? root : joinPath(root, relativeDir);
    try {
      if (!(await files.isFile(joinPath(absoluteDir, ".gitignore")))) return [];
      const baseDir = prefix === "" ? relativeDir : (relativeDir === "" ? prefix : `${prefix}/${relativeDir}`);
      return parseIgnoreText(await files.readText(joinPath(absoluteDir, ".gitignore")), baseDir);
    } catch {
      return [];
    }
  };

  const walk = async (
    relativeDir: string,
    inheritedRules: readonly IgnoreRule[],
    isRoot: boolean,
    insideDeclaredSubmodule = false,
  ): Promise<import("../domain/types.js").FileTreeEntry[]> => {
    const dirPath = relativeDir === "" ? root : joinPath(root, relativeDir);
    let entries;
    try {
      entries = await files.readdir(dirPath);
    } catch {
      return [];
    }
    const names = entries.map((entry) => entry.name).sort();
    let inSubmodule = insideDeclaredSubmodule;
    if (!isRoot && names.includes(".git")) {
      if (await shouldSkipNestedCheckout(resolver, dirPath)) return [];
      // Declared submodule: its files are not covered by the parent Git
      // ignore query, and its own ignore files are not applied by the
      // parent repository walk (matches `git ls-files` from the parent).
      inSubmodule = true;
      // However a selected nested checkout used as the analysis root is its
      // own repository and honors its own ignore rules.
      if (useGitignore) {
        for (const path of await readTrackedPaths(files, dirPath)) trackedRootRelative.add(`${relativeDir}/${path}`);
      }
    }
    const localRules = inSubmodule ? [] : await readLocalRules(relativeDir);
    const rules = localRules.length > 0 ? [...inheritedRules, ...localRules] : inheritedRules;
    const nodes: import("../domain/types.js").FileTreeEntry[] = [];
    for (const entry of entries) {
      const name = entry.name;
      const relative = relativeDir === "" ? name : `${relativeDir}/${name}`;
      if (entry.isDirectory()) {
        if (name === ".git") continue;
        if (DEFAULT_DIR_IGNORES.has(name) || name.startsWith(".")) {
          if (!(name === ".github" && options.artifacts_enabled)) continue;
        }
        if (matchesPattern(relative, name, exclude)) continue;
        if (relative.split("/").some((segment) => SKIP_SOURCE_DIRS.has(segment))) {
          if (!(name === ".github")) continue;
        }
        const children = await walk(relative, rules, false, inSubmodule);
        if (children.length > 0) nodes.push({ type: "directory", name, path: relative, children });
        continue;
      }
      if (!entry.isFile()) continue;
      if (name === ".git") continue;
      if (DEFAULT_FILE_IGNORES.has(name)) continue;
      if (matchesPattern(relative, name, exclude) || matchesPattern(relative, name, artifactExclude)) continue;
      const scopePath = prefix === "" ? relative : `${prefix}/${relative}`;
      if (useGitignore && !inSubmodule) {
        const ignored = evaluateIgnoreRules(rules, scopePath);
        if (ignored && !trackedRootRelative.has(relative)) continue;
      }
      const language = languageForPath(name);
      let content: string;
      try {
        content = await files.readText(joinPath(root, relative));
      } catch {
        continue;
      }
      if (content.includes("\u0000")) continue;
      allPaths.push(relative);
      const includeMatch = matchesIncludes(relative, name, include);
      const sourceFile: WikiSourceFile = {
        relative_path: relative,
        name,
        extension: name.includes(".") ? name.slice(name.lastIndexOf(".")) : "",
        language: language ?? "text",
        size: content.length,
        content,
      };
      allFiles.push(sourceFile);
      if (includeMatch) {
        nodes.push({ type: "file", name, path: relative, extension: sourceFile.extension, size: content.length });
      }
      if (language !== undefined && language !== "dockerfile" && includeMatch) {
        const inSkippedDir = relative.split("/").slice(0, -1).some((segment) => SKIP_SOURCE_DIRS.has(segment));
        if (!inSkippedDir && !isSkippedLanguageSource(language, relative)) included.push(sourceFile);
      }
    }
    return nodes;
  };

  const fileTree = await walk("", baseRules, true);
  return {
    files: included,
    allFiles,
    allPaths: allPaths.sort(),
    fileTree: { type: "directory", name: root.split("/").pop() ?? "repo", path: ".", children: fileTree },
    gitRoot: root,
  };
}

export interface BuiltGraph {
  components: Record<string, WikiNode>;
  leaf_nodes: string[];
  nodes: WikiNode[];
  relationships: import("../domain/types.js").CallRelationship[];
  artifact_index?: import("../domain/types.js").ArtifactIndex;
  files: WikiSourceFile[];
  allFiles: WikiSourceFile[];
  allPaths: string[];
  fileTree: import("../domain/types.js").FileTreeEntry;
  gitRoot: string;
}

export async function buildWikiGraph(
  files: FileStore,
  gitRoot: string,
  options: Pick<WikiOptions, "include" | "exclude" | "use_gitignore" | "artifact_exclude" | "artifacts_enabled" | "artifact_token_budget" | "with_prose">,
): Promise<BuiltGraph> {
  const collected = await collectRepository(files, gitRoot, options);
  const analyzed = analyzeSourceFiles(collected.files, collected.allFiles);
  const components: Record<string, WikiNode> = {};
  for (const node of analyzed.nodes) components[node.id] = node;
  let relationships = analyzed.relationships;
  let artifactIndex: import("../domain/types.js").ArtifactIndex | undefined;
  if (options.artifacts_enabled) {
    const artifacts = analyzeArtifacts(collected.allFiles, analyzed.nodes, {
      enabled: true,
      token_budget: options.artifact_token_budget,
      with_prose: options.with_prose,
      exclude_patterns: options.artifact_exclude ?? [],
      per_file_bytes: 16_384,
      per_class_files: 40,
      per_file_units: 25,
    });
    artifactIndex = artifacts.index;
    for (const node of artifacts.nodes) components[node.id] = node;
    relationships = [...relationships, ...artifacts.relationships];
    for (const rel of relationships) {
      if (!rel.is_resolved || rel.caller === rel.callee) continue;
      const caller = components[rel.caller];
      if (!caller || !Object.hasOwn(components, rel.callee)) continue;
      if (!caller.depends_on.includes(rel.callee)) caller.depends_on.push(rel.callee);
    }
    for (const node of Object.values(components)) node.depends_on.sort();
  }
  // File entries for symbol-free source files.
  const codeFilePaths = new Set<string>();
  for (const node of Object.values(components)) {
    if (node.component_type !== "artifact") codeFilePaths.add(node.relative_path);
  }
  for (const file of collected.files) {
    if (codeFilePaths.has(file.relative_path)) continue;
    const lines = file.content.split(/\r?\n/);
    const id = `${file.relative_path}::__file__`;
    components[id] = {
      id,
      name: "__file__",
      component_type: "file",
      node_type: "file",
      file_path: joinPath(gitRoot, file.relative_path),
      relative_path: file.relative_path,
      depends_on: [],
      source_code: file.content,
      start_line: 1,
      end_line: Math.max(1, lines.length),
      has_docstring: true,
      docstring: file.content.slice(0, 200),
      parameters: null,
      language: file.language,
      display_name: `${file.relative_path}::__file__`,
      component_id: id,
      qualified_name: file.relative_path,
    };
  }
  const graph = buildGraphFromComponents(components);
  const leaves = getLeafNodes(graph, components);
  return {
    components,
    leaf_nodes: leaves,
    nodes: Object.values(components).sort((a, b) => a.id.localeCompare(b.id)),
    relationships: relationships.filter((rel) => Object.hasOwn(components, rel.caller) && Object.hasOwn(components, rel.callee)),
    ...(artifactIndex === undefined ? {} : { artifact_index: artifactIndex }),
    files: collected.files,
    allFiles: collected.allFiles,
    allPaths: collected.allPaths,
    fileTree: collected.fileTree,
    gitRoot: collected.gitRoot,
  };
}

export function resolveRepoPath(root: string, relative: string): string {
  return isAbsolutePath(relative) ? relative : resolvePath(root, relative);
}

export function relativeToRepo(root: string, path: string): string {
  const rel = relativePosixPath(root, resolvePath(path));
  return rel === "." ? "" : rel;
}

export { validateModuleFileCoverage };
