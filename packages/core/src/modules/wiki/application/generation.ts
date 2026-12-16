import { InputError } from "../../../kernel/errors.js";
import type { Clock } from "../../../kernel/clock.js";
import type { FileStore } from "../../../kernel/files.js";
import { joinPath } from "../../../kernel/paths.js";
import { truncateBytes } from "../../../kernel/text.js";
import type { ModelTurnRequest, ModelTurnResponse } from "../../../platform/model.js";
import type { ModuleTree, WikiGenerationMetadata, WikiNode, WikiOptions } from "../domain/types.js";
import { canSplitModule, collectModuleIds, completeFileCandidates, componentFiles, isLeafModule, iterTreePaths, moduleAt, validateModuleFileCoverage } from "../domain/graph.js";
import { docRelpaths, moduleDocRelpath, normalizeLayout, OVERVIEW_FILENAME, OVERVIEW_STEM, relativeLink, rewritePageLinks } from "../domain/layout.js";
import { formatMermaidReport, validateMermaidContent } from "../domain/mermaid.js";
import { formatOverviewPrompt, formatSystemPrompt, formatUserPrompt, renderTreeOutline } from "../domain/prompts.js";
import { MODULE_TREE_FILENAME, REFERENCE_INDEX_FILENAME, TEMP_DIR, ensureDir, listDocFiles, writeJsonFile } from "./docs.js";

export interface WikiLlm {
  readonly provider: string;
  readonly model: string;
  complete(prompt: string, system?: string, signal?: AbortSignal): Promise<string | null>;
  turn?(request: ModelTurnRequest, signal?: AbortSignal): Promise<ModelTurnResponse>;
  /** Optional independent clustering model role; falls back to `complete`. */
  clusterProvider?: string;
  clusterModel?: string;
  clusterComplete?(prompt: string, system?: string, signal?: AbortSignal): Promise<string | null>;
}

export interface GenerationDeps {
  files: FileStore;
  clock: Clock;
  repoName: string;
  docsDir: string;
  layout: WikiLayoutValue;
  options: WikiOptions;
  components: Record<string, WikiNode>;
  leafNodes: string[];
  tree: ModuleTree;
  llm?: WikiLlm;
  signal?: AbortSignal;
  customInstructions?: string | undefined;
  artifactIndexText?: string | undefined;
  commitId?: string | null;
  generatorVersion?: string;
  usageSummary?: () => Promise<Record<string, unknown>>;
}

export type WikiLayoutValue = "hierarchical" | "flat";

export interface GeneratedDocResult {
  files: string[];
  tree: ModuleTree;
  pages: Record<string, string>;
}

function buildDiagram(title: string, lines: readonly string[]): string {
  return [`\`\`\`mermaid`, `graph TD`, `  A["${title.replaceAll('"', "'")}"]`, ...lines, "```"].join("\n");
}

function componentRef(node: WikiNode): string {
  return `\`${node.id}\``;
}

export function renderDeterministicPage(options: {
  moduleName: string;
  modulePath: readonly string[];
  layout: WikiLayoutValue;
  componentIds: readonly string[];
  components: Readonly<Record<string, WikiNode>>;
  tree: ModuleTree;
  childDocs?: Record<string, string>;
  isRepo?: boolean;
}): string {
  const { moduleName, modulePath, layout, components } = options;
  const nodes = options.componentIds.map((id) => components[id]).filter((node): node is WikiNode => node !== undefined).sort((a, b) => a.id.localeCompare(b.id));
  const title = options.isRepo ? options.moduleName : moduleName;
  const lines: string[] = [`# ${title}`, ""];
  lines.push(options.isRepo
    ? `Repository overview for ${options.moduleName}.`
    : `Documentation for module ${modulePath.join(" / ") || moduleName}.`);
  lines.push("");
  lines.push("## Architecture", "");
  const graphLines: string[] = [];
  nodes.slice(0, 24).forEach((node, index) => {
    const id = `N${index}`;
    graphLines.push(`  ${id}["${node.name.replaceAll('"', "'")}"]`);
  });
  const ids = new Map(nodes.slice(0, 24).map((node, index) => [node.id, `N${index}`]));
  for (const node of nodes.slice(0, 24)) {
    for (const dep of node.depends_on.slice(0, 8)) {
      const target = ids.get(dep);
      if (target) graphLines.push(`  ${ids.get(node.id)} --> ${target}`);
    }
  }
  if (graphLines.length === 0) graphLines.push('  A --> B["components"]');
  lines.push(buildDiagram(title, graphLines), "");
  lines.push("## Components", "");
  for (const node of nodes) {
    lines.push(`### ${node.name}`, "");
    lines.push(`- Kind: ${node.node_type ?? node.component_type}`);
    lines.push(`- Source: \`${node.relative_path}:${node.start_line}-${node.end_line}\``);
    if (node.docstring) lines.push(`- Summary: ${node.docstring.split("\n")[0]}`);
    if ((node.parameters ?? []).length > 0) lines.push(`- Parameters: ${(node.parameters ?? []).join(", ")}`);
    lines.push("");
  }
  const callEdges = nodes.flatMap((node) => node.depends_on.filter((dep) => components[dep]).map((dep) => ({ from: node, to: components[dep]! })));
  if (callEdges.length > 0) {
    lines.push("## Workflows", "");
    lines.push("```mermaid", "sequenceDiagram");
    for (const edge of callEdges.slice(0, 12)) {
      const from = edge.from.name.replace(/[^\w]/g, "_").slice(0, 40) || "Caller";
      const to = edge.to.name.replace(/[^\w]/g, "_").slice(0, 40) || "Callee";
      lines.push(`  participant ${from}`, `  participant ${to}`, `  ${from}->>${to}: calls`);
    }
    lines.push("```", "");
    lines.push("## Data flow", "");
    const dataLines = callEdges.slice(0, 12).map((edge, index) => `  D${index}["${edge.from.name.replaceAll('"', "'")}"] --> D${index + 1}["${edge.to.name.replaceAll('"', "'")}"]`);
    lines.push(buildDiagram(`${title} data flow`, dataLines), "");
  }
  if (options.childDocs && Object.keys(options.childDocs).length > 0) {
    lines.push("## Modules", "");
    const currentRel = moduleDocRelpath(modulePath, layout);
    for (const [name, content] of Object.entries(options.childDocs).sort()) {
      const childPath = moduleDocRelpath([...modulePath, name], layout);
      const titleText = content.split("\n")[0]?.replace(/^#\s*/, "") || name;
      lines.push(`- [${titleText}](${relativeLink(currentRel, childPath)})`);
    }
    lines.push("");
  }
  lines.push("## Verification", "");
  lines.push("- Generated from deterministic source analysis.");
  lines.push("- Verify file paths and behavior against the current checkout before relying on this page.");
  lines.push("");
  for (const node of nodes.slice(0, 12)) lines.push(`- ${componentRef(node)}`);
  lines.push("");
  return `${truncateBytes(lines.join("\n"), 200_000).text}\n`;
}

function validateOverview(content: string): string | null {
  const stripped = content.trim();
  if (stripped === "") return "empty page";
  const withoutFences = stripped.replace(/```[\s\S]*?```/g, "");
  if (!/^#\s+\S+/m.test(withoutFences)) return "expected a Markdown heading";
  if (!/[A-Za-z]{3,}/.test(withoutFences.replace(/^#.*$/gm, ""))) return "expected explanatory body";
  return null;
}

function extractOverview(content: string): string {
  const match = /<OVERVIEW>([\s\S]*?)<\/OVERVIEW>/.exec(content);
  return (match?.[1] ?? content).trim();
}

async function safeWritePage(
  files: FileStore,
  docsDir: string,
  relativePath: string,
  content: string,
  layout: WikiLayoutValue,
): Promise<string> {
  const validation = validateMermaidContent(content, true);
  if (validation.errors.length > 0) {
    throw new InputError("wiki-mermaid", `Invalid Mermaid diagram in ${relativePath}: ${validation.errors.join("; ")}`);
  }
  const hasMermaid = validation.content.split("\n").some((line) => /^ {0,3}(?:`{3,}|~{3,})\s*mermaid\b/i.test(line));
  if (!hasMermaid) {
    // Keep a diagram guarantee for generated pages.
    const withDiagram = `${validation.content.trimEnd()}\n\n## Architecture diagram\n\n\`\`\`mermaid\ngraph TD\n  A["${relativePath}"]\n\`\`\`\n`;
    await files.writeTextAtomic(joinPath(docsDir, relativePath), withDiagram);
    return withDiagram;
  }
  void layout;
  await files.writeTextAtomic(joinPath(docsDir, relativePath), validation.content);
  return validation.content;
}

async function generatePageWithRetry(options: {
  deps: GenerationDeps;
  moduleName: string;
  modulePath: readonly string[];
  prompt: string;
  system: string;
  fallback: string;
  isOverview?: boolean;
}): Promise<string> {
  const { deps } = options;
  if (deps.llm) {
    let correction = "";
    let previous = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const prompt = [
        options.prompt,
        correction ? `\n<VALIDATION_FAILURE>${correction}</VALIDATION_FAILURE>` : "",
        previous ? `\n<PREVIOUS_DRAFT>\n${previous}\n</PREVIOUS_DRAFT>` : "",
      ].filter(Boolean).join("\n");
      let response: string | null = null;
      try {
        response = await deps.llm.complete(prompt, options.system, deps.signal);
      } catch {
        response = null;
      }
      if (response === null) break;
      const extracted = extractOverview(response);
      const error = options.isOverview ? validateOverview(extracted) : validatePageText(extracted);
      if (error === null) {
        const mermaid = validateMermaidContent(extracted, true);
        if (mermaid.errors.length === 0) return `${mermaid.content.trimEnd()}\n`;
        correction = `Mermaid validation failed: ${mermaid.errors.join("; ")}\n${formatMermaidReport(mermaid, options.moduleName)}`;
        previous = mermaid.content;
        continue;
      }
      correction = error;
      previous = extracted;
    }
  }
  return options.fallback;
}

function validatePageText(text: string): string | null {
  if (text.trim() === "") return "empty page";
  if (!/^#\s+\S+/m.test(text)) return "expected a Markdown heading";
  const withoutFences = text.replace(/```[\s\S]*?```/g, "");
  if (!/[A-Za-z]{2,}/.test(withoutFences.replace(/^#.*$/gm, ""))) return "expected explanatory body";
  return null;
}

export async function generateDocumentation(deps: GenerationDeps): Promise<GeneratedDocResult> {
  await ensureDir(deps.files, deps.docsDir);
  const tree = JSON.parse(JSON.stringify(deps.tree)) as ModuleTree;
  const generatedFiles = new Set<string>();
  const pages: Record<string, string> = {};

  // Expand large leaf modules into child pages recursively when allowed.
  const expand = async (path: readonly string[]): Promise<void> => {
    const node = moduleAt(tree, path);
    if (!node || !isLeafModule(node)) return;
    if (!canSplitModule(deps.components, node.components ?? [], deps.options, path.length, deps.options.max_depth)) return;
    const files = [...componentFiles(node.components ?? [], deps.components)].sort();
    if (files.length <= 1) return;
    const groups = new Map<string, string[]>();
    for (const id of node.components ?? []) {
      const file = deps.components[id]?.relative_path ?? "";
      const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
      const key = dir === "" ? "root" : dir.split("/").slice(-1)[0]!;
      const list = groups.get(key) ?? [];
      list.push(id);
      groups.set(key, list);
    }
    if (groups.size <= 1) return;
    for (const [name, ids] of [...groups.entries()].sort()) {
      if (Object.hasOwn(node.children, name)) continue;
      node.children[name] = {
        path: ids[0] ? (deps.components[ids[0]]?.relative_path ?? "").replace(/\/[^/]+$/, "") : "",
        components: ids.sort(),
        children: {},
      };
    }
  };
  for (const path of iterTreePaths(tree).map((entry) => entry.path)) {
    await expand(path);
  }
  validateModuleFileCoverage(tree, deps.components);

  const writeTree = async (): Promise<void> => {
    await writeJsonFile(deps.files, joinPath(deps.docsDir, MODULE_TREE_FILENAME), tree);
  };
  await writeTree();

  const processModule = async (path: readonly string[]): Promise<void> => {
    const node = moduleAt(tree, path);
    if (!node) return;
    const moduleName = path[path.length - 1]!;
    const relPath = moduleDocRelpath(path, deps.layout);
    if (isLeafModule(node)) {
      if (await shouldReusePage(deps.files, deps.docsDir, relPath)) {
        pages[moduleName] = await deps.files.readText(joinPath(deps.docsDir, relPath));
        generatedFiles.add(relPath);
        return;
      }
      const componentIds = [...(node.components ?? [])].sort();
      const prompt = formatUserPrompt({
        moduleName,
        modulePath: path,
        coreComponentIds: componentIds,
        components: deps.components,
        moduleTree: tree,
        layout: deps.layout,
        ...(deps.artifactIndexText ? { artifactIndexText: deps.artifactIndexText } : {}),
      });
      const fallback = renderDeterministicPage({
        moduleName,
        modulePath: path,
        layout: deps.layout,
        componentIds,
        components: deps.components,
        tree,
      });
      const content = await generatePageWithRetry({
        deps,
        moduleName,
        modulePath: path,
        prompt,
        system: formatSystemPrompt({ moduleName, modulePath: path, layout: deps.layout, customInstructions: deps.customInstructions, complex: false }),
        fallback,
        isOverview: false,
      });
      const saved = await safeWritePage(deps.files, deps.docsDir, relPath, content, deps.layout);
      pages[moduleName] = saved;
      generatedFiles.add(relPath);
      return;
    }
    for (const child of Object.keys(node.children).sort()) await processModule([...path, child]);
    if (await shouldReusePage(deps.files, deps.docsDir, relPath)) {
      pages[moduleName] = await deps.files.readText(joinPath(deps.docsDir, relPath));
      generatedFiles.add(relPath);
      return;
    }
    const childDocs: Record<string, string> = {};
    for (const [name, info] of Object.entries(node.children).sort()) {
      const childRel = moduleDocRelpath([...path, name], deps.layout);
      if (await deps.files.isFile(joinPath(deps.docsDir, childRel))) childDocs[name] = await deps.files.readText(joinPath(deps.docsDir, childRel));
      void info;
    }
    const prompt = formatOverviewPrompt({ moduleName, modulePath: path, children: childDocs, layout: deps.layout, isRepo: false });
    const fallback = renderDeterministicPage({
      moduleName,
      modulePath: path,
      layout: deps.layout,
      componentIds: node.components ?? [],
      components: deps.components,
      tree,
      childDocs,
    });
    const content = await generatePageWithRetry({
      deps,
      moduleName,
      modulePath: path,
      prompt,
      system: formatSystemPrompt({ moduleName, modulePath: path, layout: deps.layout, customInstructions: deps.customInstructions, complex: true }),
      fallback,
      isOverview: true,
    });
    pages[moduleName] = await safeWritePage(deps.files, deps.docsDir, relPath, content, deps.layout);
    generatedFiles.add(relPath);
  };

  if (Object.keys(tree).length > 0) {
    for (const top of Object.keys(tree).sort()) await processModule([top]);
  } else {
    // Whole-repository page in overview.md.
    const rootRel = OVERVIEW_FILENAME;
    if (!(await shouldReusePage(deps.files, deps.docsDir, rootRel))) {
      const componentIds = completeFileCandidates(deps.leafNodes.length > 0 ? deps.leafNodes : Object.keys(deps.components), deps.components);
      const fallback = renderDeterministicPage({
        moduleName: deps.repoName,
        modulePath: [],
        layout: deps.layout,
        componentIds,
        components: deps.components,
        tree,
        isRepo: true,
      });
      const prompt = formatUserPrompt({
        moduleName: deps.repoName,
        modulePath: [],
        coreComponentIds: componentIds,
        components: deps.components,
        moduleTree: tree,
        layout: deps.layout,
        ...(deps.artifactIndexText ? { artifactIndexText: deps.artifactIndexText } : {}),
      });
      const content = await generatePageWithRetry({
        deps,
        moduleName: deps.repoName,
        modulePath: [],
        prompt,
        system: formatSystemPrompt({ moduleName: deps.repoName, modulePath: [], layout: deps.layout, customInstructions: deps.customInstructions, complex: false }),
        fallback,
        isOverview: true,
      });
      pages.overview = await safeWritePage(deps.files, deps.docsDir, rootRel, content, deps.layout);
      generatedFiles.add(rootRel);
    }
  }

  // Repository overview page.
  if (Object.keys(tree).length > 0) {
    const overviewRel = OVERVIEW_FILENAME;
    if (!(await shouldReusePage(deps.files, deps.docsDir, overviewRel))) {
      const topDocs: Record<string, string> = {};
      for (const name of Object.keys(tree).sort()) {
        const rel = moduleDocRelpath([name], deps.layout);
        if (await deps.files.isFile(joinPath(deps.docsDir, rel))) topDocs[name] = await deps.files.readText(joinPath(deps.docsDir, rel));
      }
      const prompt = formatOverviewPrompt({ moduleName: deps.repoName, modulePath: [], children: topDocs, layout: deps.layout, isRepo: true });
      const fallback = renderDeterministicPage({
        moduleName: deps.repoName,
        modulePath: [],
        layout: deps.layout,
        componentIds: collectModuleIds(tree),
        components: deps.components,
        tree,
        childDocs: topDocs,
        isRepo: true,
      });
      const content = await generatePageWithRetry({
        deps,
        moduleName: deps.repoName,
        modulePath: [],
        prompt,
        system: formatSystemPrompt({ moduleName: deps.repoName, modulePath: [], layout: deps.layout, customInstructions: deps.customInstructions, complex: true }),
        fallback,
        isOverview: true,
      });
      pages.overview = await safeWritePage(deps.files, deps.docsDir, overviewRel, content, deps.layout);
      generatedFiles.add(overviewRel);
    }
  }

  await writeTree();
  // Save reference index for incremental updates.
  await buildReferenceIndex(deps.files, deps.docsDir, deps.components, tree);
  return { files: [...generatedFiles].sort(), tree, pages };
}

async function shouldReusePage(files: FileStore, docsDir: string, relPath: string): Promise<boolean> {
  const path = joinPath(docsDir, relPath);
  if (!(await files.isFile(path))) return false;
  const text = await files.readText(path);
  return validateOverview(text) === null;
}

export async function buildReferenceIndex(
  files: FileStore,
  docsDir: string,
  components: Readonly<Record<string, WikiNode>>,
  tree: ModuleTree,
): Promise<Record<string, { links: string[]; ids: string[]; names: string[] }>> {
  const pages = await listDocFiles(files, docsDir, tree);
  const knownIds = new Set(Object.keys(components));
  const knownNames = new Set<string>();
  for (const node of Object.values(components)) {
    if (node.name && node.name.length >= 3) knownNames.add(node.name);
  }
  const knownPages = new Set(Object.keys(pages));
  for (const entry of iterTreePaths(tree)) knownPages.add(entry.path[entry.path.length - 1]!);
  const result: Record<string, { links: string[]; ids: string[]; names: string[] }> = {};
  for (const [stem, rel] of Object.entries(pages).sort()) {
    const text = await files.readText(joinPath(docsDir, rel));
    const links = new Set<string>();
    for (const match of text.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>#]+\.md)(?:#[^)]*)?>?\s*\)/g)) {
      const target = match[1]!;
      const base = target.includes("/") ? target.slice(target.lastIndexOf("/") + 1) : target;
      links.add(base.replace(/\.md$/, ""));
    }
    for (const match of text.matchAll(/(?<![\w/])([A-Za-z0-9_\-]+)\.md\b/g)) {
      if (knownPages.has(match[1]!)) links.add(match[1]!);
    }
    const ids = new Set<string>();
    for (const match of text.matchAll(/[\w./-]+::[\w.$<>-]+/g)) if (knownIds.has(match[0])) ids.add(match[0]);
    const refNames = new Set<string>();
    for (const match of text.matchAll(/`([^`\n]{2,120})`/g)) {
      for (const word of match[1]!.matchAll(/[A-Za-z_][\w]*/g)) {
        if (knownNames.has(word[0])) refNames.add(word[0]);
      }
    }
    result[stem] = { links: [...links].sort(), ids: [...ids].sort(), names: [...refNames].sort() };
  }
  await writeJsonFile(files, joinPath(docsDir, TEMP_DIR, REFERENCE_INDEX_FILENAME), result);
  return result;
}

export function inverseReferenceIndex(index: Readonly<Record<string, { links: string[]; ids: string[]; names: string[] }>>): Record<string, string[]> {
  const inverse: Record<string, Set<string>> = {};
  for (const [page, refs] of Object.entries(index)) {
    for (const key of [...refs.links, ...refs.ids, ...refs.names]) {
      (inverse[key] ??= new Set()).add(page);
    }
  }
  return Object.fromEntries(Object.entries(inverse).map(([key, value]) => [key, [...value].sort()]));
}

export function deterministicRenderedMetadata(options: {
  repoPath: string;
  provider: string;
  mainModel: string;
  version: string;
  commitId: string | null;
  language: string | null;
  layout: WikiLayoutValue;
  components: number;
  leafNodes: number;
  maxDepth: number;
  filesGenerated: string[];
  usage: Record<string, unknown>;
}): WikiGenerationMetadata {
  return {
    generation_info: {
      timestamp: new Date().toISOString(),
      provider: options.provider,
      main_model: options.mainModel,
      generator_version: options.version,
      repo_path: options.repoPath,
      commit_id: options.commitId,
      language: options.language,
      layout: options.layout,
    },
    statistics: {
      total_components: options.components,
      leaf_nodes: options.leafNodes,
      max_depth: options.maxDepth,
    },
    files_generated: options.filesGenerated,
    usage: options.usage,
  };
}

export { docRelpaths, normalizeLayout, rewritePageLinks, renderTreeOutline };
export { extractOverview, validateOverview };


/** Generate (or fallback-render) one module/parent/repository page without writing it. */
export async function generateSingleModulePage(
  deps: GenerationDeps,
  options: {
    moduleName: string;
    modulePath: readonly string[];
    componentIds: readonly string[];
    childDocs?: Record<string, string>;
    isRepo?: boolean;
    forceOverview?: boolean;
  },
): Promise<string> {
  const modulePath = options.modulePath;
  const info = modulePath.length > 0 ? moduleAt(deps.tree, modulePath) : undefined;
  const isLeaf = modulePath.length === 0 ? false : info ? isLeafModule(info) : options.componentIds.length > 0;
  const childDocs = options.childDocs ?? {};
  let prompt: string;
  let fallback: string;
  let complex: boolean;
  if (options.isRepo || options.forceOverview || !isLeaf) {
    complex = true;
    if (options.isRepo) {
      prompt = formatOverviewPrompt({ moduleName: options.moduleName, modulePath: [], children: childDocs, layout: deps.layout, isRepo: true });
      fallback = renderDeterministicPage({
        moduleName: options.moduleName,
        modulePath: [],
        layout: deps.layout,
        componentIds: options.componentIds,
        components: deps.components,
        tree: deps.tree,
        childDocs,
        isRepo: true,
      });
    } else {
      prompt = formatOverviewPrompt({ moduleName: options.moduleName, modulePath, children: childDocs, layout: deps.layout, isRepo: false });
      fallback = renderDeterministicPage({
        moduleName: options.moduleName,
        modulePath,
        layout: deps.layout,
        componentIds: options.componentIds,
        components: deps.components,
        tree: deps.tree,
        childDocs,
      });
    }
  } else {
    complex = false;
    prompt = formatUserPrompt({
      moduleName: options.moduleName,
      modulePath,
      coreComponentIds: options.componentIds,
      components: deps.components,
      moduleTree: deps.tree,
      layout: deps.layout,
      ...(deps.artifactIndexText ? { artifactIndexText: deps.artifactIndexText } : {}),
    });
    fallback = renderDeterministicPage({
      moduleName: options.moduleName,
      modulePath,
      layout: deps.layout,
      componentIds: options.componentIds,
      components: deps.components,
      tree: deps.tree,
    });
  }
  const content = await generatePageWithRetry({
    deps,
    moduleName: options.moduleName,
    modulePath,
    prompt,
    system: formatSystemPrompt({ moduleName: options.moduleName, modulePath, layout: deps.layout, customInstructions: deps.customInstructions, complex }),
    fallback,
    isOverview: options.isRepo || options.forceOverview || !isLeaf,
  });
  if (!options.isRepo && options.moduleName !== OVERVIEW_STEM) void 0;
  return content;
}
