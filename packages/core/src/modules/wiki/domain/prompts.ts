import { MERMAID_GUIDELINES } from "./mermaid.js";
import { docRelpaths, moduleDocFile, relativeLink } from "./layout.js";
import { renderArtifactIndex } from "./artifacts.js";
import type { ModuleTree, WikiLayout, WikiNode } from "./types.js";

export const PROMPT_TYPES = ["cluster", "system_complex", "system_leaf", "user", "overview_module", "overview_repo"] as const;

export const PROMPT_DESCRIPTIONS: Record<string, { description: string; usage_hint: string }> = {
  cluster: {
    description: "Prompt for grouping components into modules. The LLM receives a component list and returns a JSON module tree.",
    usage_hint: "Use this prompt to cluster components into logical modules. The response should contain <GROUPED_COMPONENTS> JSON. Pass the component list from analyze_repo's component_index.",
  },
  system_complex: {
    description: "System prompt for documenting a complex (multi-file, parent) module. Includes sub-module delegation instructions.",
    usage_hint: "Use as the system prompt when generating docs for a parent module. The agent should create the module's page at its doc_path (from processing_order.json) with architecture overview and cross-references to sub-module docs. Pass variables module_name and module_path.",
  },
  system_leaf: {
    description: "System prompt for documenting a leaf (single-file or simple) module.",
    usage_hint: "Use as the system prompt when generating docs for a leaf module. The agent should create the module's page at its doc_path (from processing_order.json) with detailed documentation including Mermaid diagrams. Pass variables module_name and module_path.",
  },
  user: {
    description: "User prompt template that provides the module tree and core component source code.",
    usage_hint: "Use as the user/assistant prompt alongside system_leaf or system_complex. It provides the module tree context and the actual source code of core components.",
  },
  overview_module: {
    description: "Prompt for generating a parent module overview from its children's documentation.",
    usage_hint: "Use this after all child modules are documented. Provide the module tree with children's docs embedded. The response should be wrapped in <OVERVIEW> tags.",
  },
  overview_repo: {
    description: "Prompt for generating the final repository overview.",
    usage_hint: "Use this as the LAST step after all modules are documented. Provide the full module tree with child docs. Save the result as overview.md.",
  },
};

export const MAX_USER_PROMPT_CHARS = 900_000;

const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  ".py": "python", ".md": "markdown", ".sh": "bash", ".bash": "bash", ".json": "json",
  ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".ini": "ini", ".cfg": "ini",
  ".conf": "text", ".mk": "makefile", ".gradle": "groovy", ".proto": "protobuf", ".gn": "text",
  ".gni": "text", ".rake": "ruby", ".ps1": "powershell", ".xml": "xml", ".html": "html",
  ".css": "css", ".java": "java", ".js": "javascript", ".ts": "typescript", ".cpp": "cpp",
  ".c": "c", ".h": "c", ".hpp": "cpp", ".tsx": "typescript", ".cc": "cpp", ".cxx": "cpp",
  ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".cs": "csharp",
  ".kt": "kotlin", ".kts": "kotlin", ".scala": "scala", ".sc": "scala", ".rs": "rust",
  ".dart": "dart", ".go": "go", ".zig": "zig", ".lean": "lean", ".vue": "vue",
  ".php": "php", ".phtml": "php", ".inc": "php", ".rb": "ruby",
  Dockerfile: "dockerfile", Containerfile: "dockerfile", Makefile: "makefile",
  GNUmakefile: "makefile", Jenkinsfile: "groovy", Rakefile: "ruby", Gemfile: "ruby",
};

export function fenceLanguage(path: string): string {
  const base = path.replaceAll("\\", "/").split("/").pop() ?? path;
  if (base in EXTENSION_TO_LANGUAGE) return EXTENSION_TO_LANGUAGE[base]!;
  if (base.includes(".")) {
    const ext = `.${base.slice(base.lastIndexOf(".") + 1).toLowerCase()}`;
    if (ext in EXTENSION_TO_LANGUAGE) return EXTENSION_TO_LANGUAGE[ext]!;
    const stem = base.split(".")[0]!;
    if (stem in EXTENSION_TO_LANGUAGE) return EXTENSION_TO_LANGUAGE[stem]!;
  }
  return "text";
}

function layoutFields(moduleName: string, modulePath: readonly string[], layout: WikiLayout): Record<string, string> {
  const docFile = moduleDocFile(moduleName, modulePath, layout);
  if (layout === "flat") {
    return {
      doc_file: docFile,
      sub_module_location: "in the working directory under the name of `sub-module_name.md`",
      uniqueness_reason: "all docs share one flat directory",
    };
  }
  const folder = modulePath.length > 0 ? `${docFile.slice(0, -3)}/` : "";
  return {
    doc_file: docFile,
    sub_module_location: folder
      ? `by generate_sub_module_documentation under \`${folder}\` as \`sub-module_name.md\``
      : "by generate_sub_module_documentation as `sub-module_name.md`",
    uniqueness_reason: "the module name is the page's filename",
  };
}

export function formatLinksNote(moduleName: string, modulePath: readonly string[], layout: WikiLayout): string {
  if (layout === "flat") {
    return "* NOTE: Know that all documentation files are saved in the same folder not structured as module tree. e.g. [alt text]([ref_module_name].md)";
  }
  const docFile = moduleDocFile(moduleName, modulePath, layout);
  const childrenHint = modulePath.length > 0 ? ` and its sub-module pages go in \`${docFile.slice(0, -3)}/\`` : "";
  return `* NOTE: Documentation files are organized in folders mirroring the module tree; each module above is listed with its page path (relative to the docs working directory). Your page is \`${docFile}\`${childrenHint}. Link to other pages with paths relative to your page, e.g. from \`a/b.md\` to \`c.md\` write [alt text](../c.md) and to \`a/b/d.md\` write [alt text](b/d.md).`;
}

export function renderTreeOutline(
  tree: ModuleTree,
  current = "",
  docPaths?: Readonly<Record<string, string>>,
  includeComponents = true,
  prefix = "",
  depth = 0,
): string {
  const lines: string[] = [];
  for (const [name, node] of Object.entries(tree)) {
    const label = docPaths && docPaths[name] ? `${name} [page: ${docPaths[name]}]` : name;
    lines.push(`${"  ".repeat(depth)}${label}${name === current ? " (current module)" : ""}`);
    if (includeComponents) {
      const byFile = new Map<string, string[]>();
      for (const component of node.components ?? []) {
        const index = component.indexOf("::");
        const file = index >= 0 ? component.slice(0, index) : "";
        const symbol = index >= 0 ? component.slice(index + 2) : component;
        const list = byFile.get(file) ?? [];
        list.push(symbol);
        byFile.set(file, list);
      }
      for (const [file, names] of byFile) lines.push(`${"  ".repeat(depth + 1)}${file ? ` ${file}: ` : " "}${names.join(", ")}`);
    }
    if (node.children && Object.keys(node.children).length > 0) {
      lines.push(`${"  ".repeat(depth + 1)}Children:`);
      lines.push(renderTreeOutline(node.children, current, docPaths, includeComponents, prefix, depth + 2));
    }
  }
  return lines.filter((line) => line !== "").join("\n");
}

export function formatSystemPrompt(options: {
  moduleName: string;
  modulePath: readonly string[];
  layout: WikiLayout;
  customInstructions?: string | undefined;
  complex?: boolean;
}): string {
  const fields = layoutFields(options.moduleName, options.modulePath, options.layout);
  const custom = options.customInstructions ? `\n\n<CUSTOM_INSTRUCTIONS>\n${options.customInstructions}\n</CUSTOM_INSTRUCTIONS>` : "";
  const role = "You are an AI documentation assistant. Your task is to generate comprehensive system documentation based on a given module name and its core code components.";
  const mermaid = MERMAID_GUIDELINES;
  if (options.complex) {
    return [
      role,
      "<DOCUMENTATION_STRUCTURE>",
      `1. **Main Documentation File** (\`${fields.doc_file}\`): introduction, architecture overview with diagrams, sub-modules, links to related module pages.`,
      `2. **Sub-module Documentation** (if applicable): save under \`${fields.sub_module_location}\`; names must be unique across the whole wiki (${fields.uniqueness_reason}).`,
      "3. **Visual Documentation**: Mermaid diagrams for architecture, dependencies, data flow and interactions.",
      "</DOCUMENTATION_STRUCTURE>",
      "<WORKFLOW>",
      "1. Analyze the provided components and module structure.",
      `2. Create \`${fields.doc_file}\` with overview and architecture in the working directory.`,
      "3. For complex modules with multiple files, delegate cohesive sub-modules via generate_sub_module_documentation; if delegation is rejected, document the code directly here.",
      "4. Include relevant Mermaid diagrams throughout.",
      "5. Adjust the main page once at the end to cross-reference all final pages.",
      "</WORKFLOW>",
      mermaid,
      custom,
    ].filter(Boolean).join("\n\n");
  }
  return [
    role,
    "<DOCUMENTATION_REQUIREMENTS>",
    `1. Structure: brief introduction, then comprehensive documentation with Mermaid diagrams. Save the page at \`${fields.doc_file}\`.`,
    "2. Diagrams: include architecture, dependencies, data flow, component interaction and process flows as relevant.",
    "3. References: link to other module documentation instead of duplicating information.",
    "</DOCUMENTATION_REQUIREMENTS>",
    "<WORKFLOW>",
    "1. Analyze provided code components and module structure.",
    "2. Explore dependencies between components if needed.",
    `3. Generate the complete ${fields.doc_file} documentation file.`,
    "</WORKFLOW>",
    mermaid,
    custom,
  ].filter(Boolean).join("\n\n");
}

export function formatLeafSystemPrompt(options: {
  moduleName: string;
  modulePath: readonly string[];
  layout: WikiLayout;
  customInstructions?: string | undefined;
}): string {
  const prompt = formatSystemPrompt({ ...options, complex: false });
  const docFile = moduleDocFile(options.moduleName, options.modulePath, options.layout);
  return prompt.includes(`${docFile} documentation file`) ? prompt : `${prompt}\n\nWrite the ${docFile} documentation file.`;
}

export function formatUserPrompt(options: {
  moduleName: string;
  modulePath: readonly string[];
  coreComponentIds: readonly string[];
  components: Readonly<Record<string, WikiNode>>;
  moduleTree: ModuleTree;
  layout: WikiLayout;
  artifactIndexText?: string | undefined;
  moduleTreeLineLimit?: number;
}): string {
  const docPaths = options.layout === "flat" ? undefined : docRelpaths(options.moduleTree, options.layout);
  const treeStr = renderTreeOutline(options.moduleTree, options.moduleName, docPaths);
  const linksNote = formatLinksNote(options.moduleName, options.modulePath, options.layout);
  const grouped = new Map<string, string[]>();
  for (const componentId of options.coreComponentIds) {
    const node = options.components[componentId];
    if (!node) continue;
    const list = grouped.get(node.relative_path) ?? [];
    list.push(componentId);
    grouped.set(node.relative_path, list);
  }
  const codeSections: string[] = [];
  for (const [path, ids] of grouped) {
    const lines = [`# File: ${path}`, "", "## Core Components in this file:"];
    for (const id of ids) lines.push(`- ${id}`);
    lines.push("", "## File Content:", `\`\`\`${fenceLanguage(path)}`);
    const nodes = ids.map((id) => options.components[id]).filter((node): node is WikiNode => node !== undefined);
    if (nodes.length > 0 && nodes.every((node) => node.component_type === "artifact")) {
      const fileNode = nodes.find((node) => node.node_type === "artifact_file");
      if (fileNode?.source_code) lines.push(fileNode.source_code);
      else {
        const rel = nodes[0]!.relative_path;
        const base = rel.split("/").pop() ?? rel;
        const fileNodeId = `${rel}::${base}`;
        const full = options.components[fileNodeId];
        if (full?.source_code) lines.push(full.source_code);
        else lines.push(nodes.map((node) => node.source_code ?? "").join("\n\n"));
      }
    } else if (nodes.length > 0) {
      lines.push(nodes.map((node) => node.source_code ?? "").join("\n\n"));
    }
    lines.push("```", "");
    codeSections.push(lines.join("\n"));
  }
  const artifactIndex = options.artifactIndexText ?? renderArtifactIndex(options.components);
  const artifactSection = artifactIndex
    ? `\n\n${artifactIndex}\n* NOTE: when this module's behaviour depends on how the system is built, configured, packaged, deployed or tested, read the relevant artifact file with \`str_replace_editor\` (\`command="view"\`, \`working_dir="repo"\`, path as listed above) and cite the file path in the documentation.`
    : "";
  const hasDart = options.coreComponentIds.some((id) => options.components[id]?.relative_path.endsWith(".dart"));
  const dartSection = hasDart ? "\n\n* NOTE (Dart/Flutter): cover the widget tree, state management (State, Riverpod, Bloc/Cubit, ChangeNotifier), navigation and lifecycle/async behaviour where they apply." : "";
  const base = [
    `Generate comprehensive documentation for the ${options.moduleName} module using the provided module tree and core components.`,
    "<MODULE_TREE>",
    treeStr,
    "</MODULE_TREE>",
    "* NOTE: You can refer the other modules in the module tree based on the dependencies between their core components to make the documentation more structured and avoid repeating the same information.",
    "<CORE_COMPONENT_CODES>",
    codeSections.join("\n"),
    "</CORE_COMPONENT_CODES>",
    linksNote,
  ].join("\n\n");
  let result = base + artifactSection + dartSection;
  if (result.length > MAX_USER_PROMPT_CHARS) {
    const slimTree = renderTreeOutline(options.moduleTree, options.moduleName, docPaths, false);
    result = base.replace(treeStr, `NOTE: per-module component listings were omitted because the full module tree exceeds the model input limit. Module names and hierarchy are complete; read the referenced modules' documentation files or use your code-reading tools when you need component-level detail.\n\n${slimTree}`) + artifactSection + dartSection;
  }
  if (result.length > MAX_USER_PROMPT_CHARS) {
    const excess = result.length - MAX_USER_PROMPT_CHARS + 130;
    result = result.slice(0, Math.max(0, result.length - excess)) + "\n... [file contents truncated to fit the model input limit — use your file-reading tools to read the full files]";
  }
  return result;
}

export function formatOverviewPrompt(options: {
  moduleName: string;
  modulePath: readonly string[];
  children: Record<string, string>;
  layout: WikiLayout;
  isRepo: boolean;
  customInstructions?: string | undefined;
}): string {
  const pageRel = options.modulePath.length === 0
    ? "overview.md"
    : moduleDocFile(options.moduleName, options.modulePath, options.layout);
  const childBlocks = Object.entries(options.children).map(([name, content]) => {
    const childRel = moduleDocFile(name, [...options.modulePath, name], options.layout);
    const link = relativeLink(pageRel, childRel);
    return `## Child: ${name} [link: ${link}]\n\n${content}`;
  });
  return [
    options.isRepo
      ? `You are an AI documentation assistant. Generate a brief repository overview for ${options.moduleName}.`
      : `You are an AI documentation assistant. Generate a brief overview of the \`${options.moduleName}\` module.`,
    "Include: the purpose, the end-to-end architecture visualized by Mermaid diagrams, and references to the child module documentation using the relative `link` field, e.g. [alt text](<link>).",
    "Child documentation excerpts are supplied below as context. Some excerpts may be truncated or unavailable; use only the supplied evidence and do not invent missing details. No file-reading tools are available or needed.",
    "Return the finished page wrapped in <OVERVIEW>...</OVERVIEW> with a Markdown heading and explanatory prose. Do not return plans or tool commands.",
    ...childBlocks,
    MERMAID_GUIDELINES,
    options.customInstructions ?? "",
  ].filter((part) => part !== "").join("\n\n");
}

export function formatClusterPrompt(componentIds: readonly string[], components: Readonly<Record<string, WikiNode>>, moduleTree: ModuleTree, moduleName?: string | null): string {
  const byFile = new Map<string, string[]>();
  for (const id of componentIds) {
    const node = components[id];
    if (!node) continue;
    const list = byFile.get(node.relative_path) ?? [];
    list.push(id);
    byFile.set(node.relative_path, list);
  }
  const lines: string[] = [];
  if (Object.keys(moduleTree).length > 0) {
    lines.push("<MODULE_TREE>", renderTreeOutline(moduleTree, moduleName ?? undefined), "</MODULE_TREE>", "");
    lines.push(`Here are the core entry points of the module ${moduleName ?? "repository"}, grouped by source file:`);
  } else {
    lines.push("Here are the core entry points of the repository, grouped by source file:");
  }
  lines.push("<POTENTIAL_CORE_COMPONENTS>");
  for (const file of [...byFile.keys()].sort()) {
    const ids = byFile.get(file)!;
    let header = `# ${file}`;
    if (ids.every((id) => components[id]?.component_type === "artifact")) header += ` (artifact: ${components[ids[0]!]?.artifact_class || "config"})`;
    lines.push(header);
    for (const id of ids) lines.push(`\t${id}`);
  }
  lines.push("</POTENTIAL_CORE_COMPONENTS>");
  lines.push("Assign every component ID exactly once. All IDs from the same file must stay together. Artifact components are essential: group them into a dedicated build/deployment/configuration module or attach them to what they configure.");
  lines.push("Return <GROUPED_COMPONENTS>{\"module_name\": {\"path\": \"...\", \"components\": [ids]}}</GROUPED_COMPONENTS>.");
  return lines.join("\n");
}

export function formatUpdateSystemPrompt(customInstructions?: string | undefined): string {
  return [
    "<ROLE>",
    "You maintain an existing documentation wiki for a code repository. The code moved to a new revision. Bring the affected documentation pages up to date with the smallest correct edits.",
    "</ROLE>",
    "<RULES>",
    "1. You may edit ONLY the pages in the write set below.",
    "2. Prefer surgical edits. Keep every sentence that is still true word for word.",
    "3. Per page role: leaf pages update changed components; ancestors update summaries and child links; dependents update moved contracts; referrers fix stale links or names.",
    "4. If the leaf page is better rebuilt from scratch, do not rebuild it yourself: return verdict rewrite for it and leave it untouched.",
    "5. Mermaid diagrams must stay valid. Links between pages are relative.",
    "</RULES>",
    "<OUTPUT>",
    "End with a fenced JSON block: {\"verdicts\": {\"<page>.md\": {\"verdict\": \"no-op|patch|rewrite\", \"reason\": \"...\"}}, \"pages\": {\"<page>.md\": \"full updated Markdown\"}, \"notes\": \"\"}.",
    "</OUTPUT>",
    MERMAID_GUIDELINES,
    customInstructions ? `<CUSTOM_INSTRUCTIONS>\n${customInstructions}\n</CUSTOM_INSTRUCTIONS>` : "",
  ].filter(Boolean).join("\n");
}

export function formatUpdateUserPrompt(leafName: string, report: Record<string, unknown>, writeSet: readonly string[]): string {
  return [
    `Leaf module: ${leafName}`,
    `Allowed write set: ${writeSet.join(", ") || "(empty)"}`,
    `Change report:\n${JSON.stringify(report, null, 2)}`,
  ].join("\n\n");
}

export function formatRoutingPrompt(orphans: readonly string[], components: Readonly<Record<string, WikiNode>>, moduleTree: ModuleTree, allowCreate: boolean): string {
  const tag = allowCreate ? "ORPHANS" : "CHANGED_UNTRACKED";
  return [
    allowCreate ? "Route each changed component into an existing leaf module or mark it untracked." : "The components below changed but no module lists them. Name the leaf page that answers for each change, or mark it untracked. Do not create new modules.",
    allowCreate ? "You may create a new leaf with action=create and new_leaf." : "Use action=place with an existing leaf, or action=untracked.",
    allowCreate
      ? "Return JSON: {\"decisions\":[{\"component_id\":\"...\",\"action\":\"place|create|untracked\",\"leaf\":\"...\",\"new_leaf\":\"...\",\"parent\":\"...\",\"reason\":\"...\"}]}"
      : "Return JSON: {\"decisions\":[{\"component_id\":\"...\",\"action\":\"place|untracked\",\"leaf\":\"...\",\"reason\":\"...\"}]}",
    `Tree outline:\n${renderTreeOutline(moduleTree)}`,
    `<${tag}>\n${orphans.map((id) => {
      const node = components[id];
      return `<ORPHAN id="${id}" file="${node?.relative_path ?? ""}" type="${node?.component_type ?? ""}">\n\`\`\`${fenceLanguage(node?.relative_path ?? "")}\n${(node?.source_code ?? "").slice(0, 6000)}\n\`\`\`\n</ORPHAN>`;
    }).join("\n")}\n</${tag}>`,
  ].join("\n\n");
}

export function formatStalePrompt(page: string, items: readonly unknown[]): string {
  const lines = items.map((item) => {
    if (typeof item === "string") return `- ${item}`;
    if (typeof item === "object" && item !== null) {
      const record = item as Record<string, unknown>;
      if (record.kind === "renamed") return `- renamed component: \`${record.old}\` is now \`${record.new}\``;
      if (record.kind === "deleted") return `- deleted component: \`${record.old}\` no longer exists`;
      if (record.kind === "deleted_page") return `- dangling link: \`${record.old}.md\` no longer exists${record.replacement ? `; nearest existing page: \`${record.replacement}.md\`` : ""}`;
    }
    return `- ${JSON.stringify(item)}`;
  });
  return [`Fix stale references in page ${page}. Make the smallest edits that remove or correct the stale items; everything else stays word for word.`, ...lines].join("\n");
}

export function formatStaleFixSystemPrompt(customInstructions?: string | undefined): string {
  const base = "You fix stale references in ONE documentation page after a code change. End with a fenced JSON block: {\"verdicts\": {\"<page>.md\": {\"verdict\": \"patch|no-op\", \"reason\": \"...\"}}}.\n\n" + MERMAID_GUIDELINES;
  return customInstructions ? `${base}\n<CUSTOM_INSTRUCTIONS>\n${customInstructions}\n</CUSTOM_INSTRUCTIONS>` : base;
}
