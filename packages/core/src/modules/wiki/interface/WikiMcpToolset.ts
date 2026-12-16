import type { Clock } from "../../../kernel/clock.js";
import { isRecord } from "../../../kernel/values.js";
import type { FileStore } from "../../../kernel/files.js";
import { joinPath, resolvePath, relativePosixPath, isAbsolutePath } from "../../../kernel/paths.js";
import {
  McpInvalidParamsError,
  textResult,
  type McpTool,
  type McpToolResult,
  type McpToolset,
} from "../../../infrastructure/mcp/contracts.js";
import type { ModuleTree, ProcessingOrderEntry } from "../domain/types.js";
import { moduleDocRelpath, normalizeLayout } from "../domain/layout.js";
import { formatMermaidReport, validateMermaidContent } from "../domain/mermaid.js";
import {
  PROMPT_DESCRIPTIONS,
  PROMPT_TYPES,
  formatClusterPrompt,
  formatOverviewPrompt,
  formatSystemPrompt,
  formatLeafSystemPrompt,
  formatUserPrompt,
  renderTreeOutline,
} from "../domain/prompts.js";
import { iterTreePaths } from "../domain/graph.js";
import { SessionWorkspace, WikiSessionStore, type WikiSessionState } from "../application/sessions.js";
import type { WikiService } from "../application/service.js";
import { docsLayout, loadModuleTree, readJsonFile } from "../application/docs.js";

export interface WikiMcpOptions {
  service: WikiService;
  files: FileStore;
  clock: Clock;
  store?: WikiSessionStore;
  version?: string;
}

const MAX_VALIDATED_IDS_IN_RESPONSE = 20;

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
function jsonError(message: string): McpToolResult {
  return textResult({ error: message }, true);
}
function within(base: string, target: string): boolean {
  const rel = relativePosixPath(base, target);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !isAbsolutePath(rel));
}

export class WikiMcpToolset implements McpToolset {
  readonly store: WikiSessionStore;
  constructor(readonly options: WikiMcpOptions) {
    this.store = options.store ?? new WikiSessionStore(options.files, options.clock);
  }

  listTools(): McpTool[] {
    return [
      {
        name: "analyze_repo",
        description: "Analyze a repository, build its dependency graph, and create a Wiki workspace session.",
        inputSchema: {
          type: "object",
          properties: {
            repo_path: { type: "string", description: "Absolute path to the repository" },
            output_dir: { type: "string", description: "Directory for generated Wiki pages" },
            include_patterns: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
            exclude_patterns: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
            use_gitignore: { type: "boolean", default: true, description: "Respect .gitignore files when analyzing the repository" },
          },
          required: ["repo_path"],
          additionalProperties: false,
        },
      },
      {
        name: "read_code_components",
        description: "Write the source of requested components to workspace files and return their paths.",
        inputSchema: {
          type: "object",
          properties: { session_id: { type: "string" }, component_ids: { type: "array", items: { type: "string" } } },
          required: ["session_id", "component_ids"],
          additionalProperties: false,
        },
      },
      {
        name: "write_doc_file",
        description: "Create a Markdown Wiki page, validating and repairing Mermaid diagrams.",
        inputSchema: {
          type: "object",
          properties: { session_id: { type: "string" }, filename: { type: "string" }, content: { type: "string" } },
          required: ["session_id", "filename", "content"],
          additionalProperties: false,
        },
      },
      {
        name: "edit_doc_file",
        description: "Edit a Wiki page with str_replace, insert or undo.",
        inputSchema: {
          type: "object",
          properties: {
            session_id: { type: "string" }, filename: { type: "string" },
            command: { type: "string", enum: ["str_replace", "insert", "undo"] },
            old_str: { type: "string" }, new_str: { type: "string" }, insert_line: { type: "integer" },
          },
          required: ["session_id", "filename", "command"],
          additionalProperties: false,
        },
      },
      {
        name: "save_module_tree",
        description: "Save the module hierarchy, validate component coverage, and compute processing order.",
        inputSchema: {
          type: "object",
          properties: { session_id: { type: "string" }, module_tree: { type: "object" } },
          required: ["session_id", "module_tree"],
          additionalProperties: false,
        },
      },
      {
        name: "get_processing_order",
        description: "Return the leaf-first processing order with layout-aware documentation paths.",
        inputSchema: {
          type: "object",
          properties: { session_id: { type: "string" } },
          required: ["session_id"],
          additionalProperties: false,
        },
      },
      {
        name: "get_prompt",
        description: "Return the prompt template for a Wiki generation stage.",
        inputSchema: {
          type: "object",
          properties: {
            prompt_type: { type: "string", enum: [...PROMPT_TYPES] },
            variables: { type: "object" },
          },
          required: ["prompt_type"],
          additionalProperties: false,
        },
      },
      {
        name: "close_session",
        description: "Write metadata, clean up the session workspace, and close the session.",
        inputSchema: {
          type: "object",
          properties: { session_id: { type: "string" } },
          required: ["session_id"],
          additionalProperties: false,
        },
      },
      {
        name: "generate_docs",
        description: "Legacy one-shot documentation generation through configured providers or deterministic fallback.",
        inputSchema: {
          type: "object",
          properties: {
            repo_path: { type: "string" }, output_dir: { type: "string" }, doc_type: { type: "string" },
            language: { type: "string" },
            include_patterns: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
            exclude_patterns: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
            use_gitignore: { type: "boolean", default: true },
          },
          required: ["repo_path"],
          additionalProperties: false,
        },
      },
      {
        name: "get_module_tree",
        description: "Read an existing module_tree.json and return a summary.",
        inputSchema: {
          type: "object",
          properties: { repo_path: { type: "string" }, output_dir: { type: "string" } },
          required: ["repo_path"],
          additionalProperties: false,
        },
      },
    ];
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult> {
    try {
      switch (name) {
        case "analyze_repo": return await this.analyzeRepo(args);
        case "read_code_components": return await this.readCodeComponents(args);
        case "write_doc_file": return await this.writeDocFile(args);
        case "edit_doc_file": return await this.editDocFile(args);
        case "save_module_tree": return await this.saveModuleTree(args);
        case "get_processing_order": return await this.getProcessingOrder(args);
        case "get_prompt": return this.getPrompt(args);
        case "close_session": return await this.closeSession(args);
        case "generate_docs": return await this.generateDocs(args, signal);
        case "get_module_tree": return await this.getModuleTree(args);
        default: throw new McpInvalidParamsError(`Unknown tool: ${name}`);
      }
    } catch (error) {
      if (error instanceof McpInvalidParamsError) throw error;
      return jsonError(error instanceof Error ? error.message : String(error));
    }
  }

  private async analyzeRepo(args: Record<string, unknown>): Promise<McpToolResult> {
    const repoPath = str(args.repo_path);
    if (!repoPath) throw new McpInvalidParamsError("repo_path is required");
    const outputInput = str(args.output_dir);
    const parsePatterns = (value: unknown): string[] | undefined => {
      if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter((item) => item !== "");
      if (Array.isArray(value)) return value.map(String).map((item) => item.trim()).filter((item) => item !== "");
      return undefined;
    };
    const include = parsePatterns(args.include_patterns);
    const exclude = parsePatterns(args.exclude_patterns);
    const analyzed = await this.options.service.analyzeRepoForSession({
      repo_path: repoPath,
      ...(outputInput === undefined ? {} : { output_dir: outputInput }),
      ...(include === undefined ? {} : { include_patterns: include }),
      ...(exclude === undefined ? {} : { exclude_patterns: exclude }),
      ...(typeof args.use_gitignore === "boolean" ? { use_gitignore: args.use_gitignore } : {}),
    });
    await this.options.files.mkdir(analyzed.outputDir, true);
    const session = await this.store.create({
      repo_path: analyzed.repoRoot,
      output_dir: analyzed.outputDir,
      workspace_dir: "",
      components: analyzed.graph.components,
      leaf_nodes: analyzed.graph.leaf_nodes,
      module_tree: analyzed.tree,
      analyzed_commit: await this.options.service.currentCommit(analyzed.repoRoot),
    });
    const workspace = new SessionWorkspace(this.options.files, analyzed.repoRoot, session.session_id);
    await workspace.init();
    session.workspace_dir = workspace.root;
    const components = Object.values(analyzed.graph.components).sort((a, b) => a.id.localeCompare(b.id));
    const languages: Record<string, number> = {};
    for (const node of components) languages[node.language ?? "unknown"] = (languages[node.language ?? "unknown"] ?? 0) + 1;
    const componentIndexPath = await workspace.writeJson("component_index.json", components.map((node) => ({ id: node.id, type: node.component_type, file: node.relative_path })));
    const leafPath = await workspace.writeJson("leaf_nodes.json", analyzed.graph.leaf_nodes);
    const languagesPath = await workspace.writeJson("languages.json", languages);
    const summaryPath = await workspace.writeJson("summary.json", {
      session_id: session.session_id,
      repo_name: analyzed.repoRoot.split("/").pop() ?? "repo",
      repo_path: analyzed.repoRoot,
      output_dir: analyzed.outputDir,
      total_components: components.length,
      total_leaf_nodes: analyzed.graph.leaf_nodes.length,
      languages,
      leaf_nodes_preview: analyzed.graph.leaf_nodes.slice(0, 20),
    });
    let changesPath: string | null = null;
    if (analyzed.changes !== null) changesPath = await workspace.writeJson("changes.json", analyzed.changes);
    const files: Record<string, string> = {
      component_index: componentIndexPath,
      leaf_nodes: leafPath,
      languages: languagesPath,
      summary: summaryPath,
    };
    if (changesPath !== null) files.changes = changesPath;
    return textResult({
      session_id: session.session_id,
      workspace_dir: workspace.root,
      repo_name: analyzed.repoRoot.split("/").pop() ?? "repo",
      output_dir: analyzed.outputDir,
      stats: { total_components: components.length, total_leaf_nodes: analyzed.graph.leaf_nodes.length, languages },
      files,
      changes: analyzed.changes,
      hint: analyzed.changes && !analyzed.changes.no_changes
        ? "Incremental update detected. Only update affected modules listed in 'changes.affected_modules'. Use edit_doc_file for targeted updates. Refresh cascade parent modules in 'changes.cascade_modules'."
        : "Read the files above for full data. Use read_code_components(session_id, component_ids) to read source code. Use save_module_tree(session_id, module_tree) after clustering. Call get_prompt('cluster') for clustering rules.",
    });
  }

  private requireSession(args: Record<string, unknown>): WikiSessionState {
    const id = str(args.session_id);
    if (!id) throw new McpInvalidParamsError("session_id is required");
    const session = this.store.get(id);
    if (!session) throw new Error(`Session not found or expired: ${id}`);
    return session;
  }

  private async readCodeComponents(args: Record<string, unknown>): Promise<McpToolResult> {
    const session = this.requireSession(args);
    const ids = Array.isArray(args.component_ids) ? args.component_ids.filter((id): id is string => typeof id === "string") : [];
    const workspace = new SessionWorkspace(this.options.files, session.repo_path, session.session_id);
    const files: Record<string, string> = {};
    const notFound: string[] = [];
    for (const id of ids) {
      const node = session.components[id];
      if (!node) { notFound.push(id); continue; }
      const written = await workspace.writeComponentSource(id, node.source_code ?? "", node.language ?? "text");
      files[written.filename] = id;
    }
    return textResult({
      written: Object.keys(files).length,
      not_found_count: notFound.length,
      not_found: notFound,
      source_dir: workspace.sourcesDir,
      files,
    });
  }

  private safeDocPath(session: WikiSessionState, filename: string): string {
    const name = filename.endsWith(".md") ? filename : `${filename}.md`;
    const target = isAbsolutePath(name) ? resolvePath(name) : resolvePath(session.output_dir, name);
    if (!within(session.output_dir, target)) throw new Error("Filename escapes output directory.");
    return target;
  }

  private async writeDocFile(args: Record<string, unknown>): Promise<McpToolResult> {
    const session = this.requireSession(args);
    const filename = str(args.filename);
    const content = str(args.content);
    if (!filename || content === undefined) throw new McpInvalidParamsError("filename and content are required");
    const target = this.safeDocPath(session, filename);
    if (await this.options.files.exists(target)) throw new Error(`File already exists: ${filename}. Use edit_doc_file to modify it.`);
    await this.options.files.mkdir(target.slice(0, target.lastIndexOf("/")) || session.output_dir, true);
    await this.options.files.writeTextAtomic(target, content);
    session.docs_written += 1;
    const validation = validateMermaidContent(content, true);
    if (validation.content !== content) await this.options.files.writeTextAtomic(target, validation.content);
    const rel = relativePosixPath(session.output_dir, target);
    return textResult({
      status: "created",
      path: target,
      filename,
      lines: content.split("\n").length,
      mermaid_validation: formatMermaidReport(validation, rel),
    });
  }

  private async editDocFile(args: Record<string, unknown>): Promise<McpToolResult> {
    const session = this.requireSession(args);
    const filename = str(args.filename);
    const command = str(args.command);
    if (!filename || !command) throw new McpInvalidParamsError("filename and command are required");
    const target = this.safeDocPath(session, filename);
    const rel = relativePosixPath(session.output_dir, target);
    const historyKey = target;
    if (command === "undo") {
      const history = session.registry.file_history[historyKey] ?? [];
      if (history.length === 0) throw new Error(`No edit history found for ${filename}`);
      const previous = history.pop()!;
      await this.options.files.writeTextAtomic(target, previous);
      const validation = validateMermaidContent(previous, false);
      return textResult({ status: "undone", filename, mermaid_validation: formatMermaidReport(validation, rel) });
    }
    if (!(await this.options.files.isFile(target))) throw new Error(`File not found: ${filename}. Use write_doc_file to create it.`);
    const current = await this.options.files.readText(target);
    let next = current;
    let snippetStart = 0;
    let snippetEnd = 0;
    if (command === "str_replace") {
      const oldStr = str(args.old_str);
      const newStr = str(args.new_str) ?? "";
      if (oldStr === undefined || newStr === undefined) throw new McpInvalidParamsError("str_replace requires old_str and new_str");
      if (oldStr === "") throw new Error("old_str is required for str_replace.");
      const count = current.split(oldStr).length - 1;
      if (count === 0) throw new Error(`old_str not found in ${filename}`);
      if (count > 1) throw new Error(`old_str appears ${count} times in ${filename}. Make it unique.`);
      next = current.replace(oldStr, newStr);
      const replacementLine = current.split(oldStr)[0]!.split("\n").length - 1;
      const newLineCount = newStr.split("\n").length;
      const nextLines = next.split("\n");
      snippetStart = Math.max(0, replacementLine - 4);
      snippetEnd = Math.min(nextLines.length, snippetStart + newLineCount + 8);
    } else if (command === "insert") {
      const newStr = str(args.new_str);
      if (!newStr) throw new McpInvalidParamsError("insert requires new_str");
      const lines = current.split("\n");
      const requested = typeof args.insert_line === "number" && Number.isFinite(args.insert_line) ? Math.floor(args.insert_line) : 0;
      const insertLine = Math.min(lines.length, Math.max(0, requested));
      const newStrLines = newStr.split("\n");
      lines.splice(insertLine, 0, ...newStrLines);
      next = lines.join("\n");
      snippetStart = Math.max(0, insertLine - 4);
      snippetEnd = Math.min(lines.length, snippetStart + newStrLines.length + 8);
    } else {
      throw new Error(`Unknown command: ${command}. Use str_replace, insert, or undo.`);
    }
    if (next !== current) {
      const history = session.registry.file_history[historyKey] ?? [];
      history.push(current);
      session.registry.file_history[historyKey] = history.slice(-20);
    }
    await this.options.files.writeTextAtomic(target, next);
    session.docs_written += 1;
    const validation = validateMermaidContent(next, true);
    if (validation.content !== next) await this.options.files.writeTextAtomic(target, validation.content);
    const persisted = validation.content.split("\n");
    const snippet = persisted.slice(snippetStart, Math.min(snippetEnd, persisted.length))
      .map((line, i) => `${String(snippetStart + i + 1).padStart(6)}\t${line}`).join("\n");
    return textResult({
      status: "edited",
      command,
      filename,
      snippet,
      mermaid_validation: formatMermaidReport(validation, rel),
    });
  }

  private processingOrder(tree: ModuleTree, layout: "flat" | "hierarchical"): ProcessingOrderEntry[] {
    const result: ProcessingOrderEntry[] = [];
    const visit = (nodes: ModuleTree, path: string[]): void => {
      for (const name of Object.keys(nodes).sort()) {
        const node = nodes[name]!;
        const currentPath = [...path, name];
        const children = Object.keys(node.children ?? {});
        if (children.length > 0) {
          visit(node.children, currentPath);
          result.push({
            module: name,
            path: currentPath,
            is_leaf: false,
            doc_path: moduleDocRelpath(currentPath, layout),
            components: [...(node.components ?? [])],
            children,
          });
        } else {
          result.push({
            module: name,
            path: currentPath,
            is_leaf: true,
            doc_path: moduleDocRelpath(currentPath, layout),
            components: [...(node.components ?? [])],
          });
        }
      }
    };
    visit(tree, []);
    return result;
  }

  private validateTree(tree: ModuleTree, session: WikiSessionState): {
    full: { unmatched_ids: string[]; unmatched_count: number; leftover_component_ids: string[]; leftover_component_count: number };
    response: { unmatched_ids: string[]; unmatched_count: number; unmatched_truncated: boolean; leftover_component_ids: string[]; leftover_component_count: number; leftover_truncated: boolean };
  } {
    const assigned = new Set<string>();
    for (const entry of iterTreePaths(tree)) for (const id of entry.info.components ?? []) assigned.add(id);
    const known = new Set(Object.keys(session.components));
    const leafCandidates = new Set(session.leaf_nodes);
    const unmatched = [...assigned].filter((id) => !known.has(id)).sort();
    const leftover = [...leafCandidates].filter((id) => !assigned.has(id)).sort();
    const limit = MAX_VALIDATED_IDS_IN_RESPONSE;
    return {
      full: {
        unmatched_ids: unmatched,
        unmatched_count: unmatched.length,
        leftover_component_ids: leftover,
        leftover_component_count: leftover.length,
      },
      response: {
        unmatched_ids: unmatched.slice(0, limit),
        unmatched_count: unmatched.length,
        unmatched_truncated: unmatched.length > limit,
        leftover_component_ids: leftover.slice(0, limit),
        leftover_component_count: leftover.length,
        leftover_truncated: leftover.length > limit,
      },
    };
  }

  private async saveModuleTree(args: Record<string, unknown>): Promise<McpToolResult> {
    const session = this.requireSession(args);
    const tree = args.module_tree;
    if (typeof tree !== "object" || tree === null || Array.isArray(tree)) throw new McpInvalidParamsError("module_tree must be an object");
    const moduleTree = tree as ModuleTree;
    await this.options.files.mkdir(session.output_dir, true);
    const treePath = joinPath(session.output_dir, "module_tree.json");
    const firstPath = joinPath(session.output_dir, "first_module_tree.json");
    await this.options.files.writeTextAtomic(treePath, `${JSON.stringify(moduleTree, null, 2)}\n`);
    await this.options.files.writeTextAtomic(firstPath, `${JSON.stringify(moduleTree, null, 2)}\n`);
    session.module_tree = moduleTree;
    const layout = await docsLayout(this.options.files, session.output_dir);
    const validation = this.validateTree(moduleTree, session);
    const workspace = new SessionWorkspace(this.options.files, session.repo_path, session.session_id);
    await workspace.writeJson("module_tree_validation.json", validation.full);
    const order = this.processingOrder(moduleTree, layout);
    const orderPath = await workspace.writeJson("processing_order.json", order);
    const response: Record<string, unknown> = {
      status: "saved",
      module_count: Object.keys(moduleTree).length,
      tree_path: treePath,
      first_tree_path: firstPath,
      processing_order_file: orderPath,
      validation: validation.response,
      hint: "Read the processing_order.json file for the leaf-first generation order. Process leaf modules first (is_leaf=true), then parent modules. For each leaf module: get_prompt('system_leaf') + read_code_components + write_doc_file. For each parent module: get_prompt('overview_module') + write_doc_file. Save each module's page at its doc_path (sub-folders are created automatically) and link pages with paths relative to the linking page.",
    };
    if (validation.response.unmatched_count > 0) {
      let warning = `${validation.response.unmatched_count} component id(s) in the module tree do not exist in the analysis index and will be omitted from docs: ${JSON.stringify(validation.response.unmatched_ids).replaceAll(",", ", ")}`;
      if (validation.response.unmatched_truncated) warning += " ... (see module_tree_validation.json for the full list)";
      response.warning = warning;
    }
    if (validation.response.leftover_component_count > 0) {
      let note = `${validation.response.leftover_component_count} clustering candidate component(s) are not assigned to any module and will receive no documentation: ${JSON.stringify(validation.response.leftover_component_ids).replaceAll(",", ", ")}`;
      if (validation.response.leftover_truncated) note += " ... (see module_tree_validation.json for the full list)";
      response.note = note;
    }
    return textResult(response);
  }

  private async getProcessingOrder(args: Record<string, unknown>): Promise<McpToolResult> {
    const session = this.requireSession(args);
    let tree = session.module_tree;
    if (Object.keys(tree).length === 0) {
      tree = await loadModuleTree(this.options.files, session.output_dir);
      if (Object.keys(tree).length === 0) throw new Error("Module tree not found. Call save_module_tree first.");
      session.module_tree = tree;
    }
    const layout = await docsLayout(this.options.files, session.output_dir);
    const order = this.processingOrder(tree, layout);
    const workspace = new SessionWorkspace(this.options.files, session.repo_path, session.session_id);
    const orderPath = await workspace.writeJson("processing_order.json", order);
    return textResult({ session_id: session.session_id, module_count: Object.keys(tree).length, processing_order_file: orderPath, hint: "Process leaf modules first, then parent modules, and finish with overview.md." });
  }

  private getPrompt(args: Record<string, unknown>): McpToolResult {
    const promptType = str(args.prompt_type);
    if (!promptType || !PROMPT_TYPES.includes(promptType as typeof PROMPT_TYPES[number])) {
      throw new McpInvalidParamsError(`Unknown prompt_type. Available: ${PROMPT_TYPES.join(", ")}`);
    }
    const variables = isRecord(args.variables) ? args.variables : {};
    const moduleName = str(variables.module_name) ?? "MODULE_NAME";
    const modulePathRaw = variables.module_path;
    const modulePath = Array.isArray(modulePathRaw)
      ? modulePathRaw.map(String)
      : typeof modulePathRaw === "string" ? modulePathRaw.split("/").filter(Boolean) : [moduleName];
    const layout = normalizeLayout(str(variables.layout));
    const meta = PROMPT_DESCRIPTIONS[promptType]!;
    let content = "";
    const customInstructions = str(variables.custom_instructions);
    if (promptType === "cluster") {
      const components = isRecord(variables.components)
        ? variables.components as Record<string, import("../domain/types.js").WikiNode>
        : {};
      const ids = Array.isArray(variables.components)
        ? variables.components.filter((id): id is string => typeof id === "string")
        : Array.isArray(variables.core_component_ids)
          ? variables.core_component_ids.filter((id): id is string => typeof id === "string")
          : Object.keys(components);
      const tree = isRecord(variables.module_tree) ? variables.module_tree as import("../domain/types.js").ModuleTree : {};
      content = formatClusterPrompt(ids, components, tree, str(variables.module_name));
    } else if (promptType === "system_complex") {
      content = formatSystemPrompt({ moduleName, modulePath, layout, customInstructions, complex: true });
    } else if (promptType === "system_leaf") {
      content = formatLeafSystemPrompt({ moduleName, modulePath, layout, customInstructions });
    } else if (promptType === "user") {
      const components = isRecord(variables.components)
        ? variables.components as Record<string, import("../domain/types.js").WikiNode>
        : {};
      const tree = isRecord(variables.module_tree) ? variables.module_tree as import("../domain/types.js").ModuleTree : {};
      content = formatUserPrompt({
        moduleName,
        modulePath,
        coreComponentIds: Array.isArray(variables.core_component_ids)
          ? variables.core_component_ids.filter((id): id is string => typeof id === "string")
          : [],
        components,
        moduleTree: tree,
        layout,
      });
      if (typeof variables.formatted_core_component_codes === "string") {
        content = `Generate comprehensive documentation for the ${moduleName} module.\n\n<MODULE_TREE>\n${renderTreeOutline(tree, moduleName)}\n</MODULE_TREE>\n\n<CORE_COMPONENT_CODES>\n${variables.formatted_core_component_codes}\n</CORE_COMPONENT_CODES>\n\n${content.split("</CORE_COMPONENT_CODES>").pop()?.trim() ?? ""}`;
      }
    } else if (promptType === "overview_module" || promptType === "overview_repo") {
      const childSource = isRecord(variables.children)
        ? variables.children
        : isRecord(variables.child_docs) ? variables.child_docs : {};
      const children: Record<string, string> = {};
      for (const [name, value] of Object.entries(childSource)) {
        if (typeof value === "string") children[name] = value;
      }
      content = formatOverviewPrompt({
        moduleName: promptType === "overview_repo" ? (str(variables.repo_name) ?? "REPO_NAME") : moduleName,
        modulePath,
        children,
        layout,
        isRepo: promptType === "overview_repo",
        customInstructions,
      });
      if (typeof variables.repo_structure === "string") content = `${content}\n\n${variables.repo_structure}`;
    }
    return textResult({ prompt_type: promptType, description: meta.description, usage_hint: meta.usage_hint, content });
  }

  private async closeSession(args: Record<string, unknown>): Promise<McpToolResult> {
    const session = this.requireSession(args);
    if (session.docs_written > 0) {
      await this.options.service.writeGenerationMetadataForSession({
        repoRoot: session.repo_path,
        outputDir: session.output_dir,
        tree: session.module_tree,
        components: session.components,
        commitId: session.analyzed_commit,
      });
    }
    const workspace = new SessionWorkspace(this.options.files, session.repo_path, session.session_id);
    await workspace.cleanup();
    const removed = await this.store.close(session.session_id);
    return textResult({ status: removed ? "closed" : "not_found", session_id: session.session_id });
  }

  private async generateDocs(args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult> {
    const repoPath = str(args.repo_path);
    if (!repoPath) throw new McpInvalidParamsError("repo_path is required");
    const request: import("../application/service.js").WikiGenerateRequest = { cwd: repoPath };
    const outputDir = str(args.output_dir);
    if (outputDir !== undefined) request.output = outputDir;
    const docType = str(args.doc_type);
    if (docType !== undefined) {
      const allowed: readonly import("../domain/types.js").WikiDocType[] = ["api", "architecture", "user-guide", "developer"];
      if (!allowed.includes(docType as import("../domain/types.js").WikiDocType)) {
        throw new McpInvalidParamsError(`doc_type must be one of ${allowed.join(", ")}`);
      }
      request.doc_type = docType as import("../domain/types.js").WikiDocType;
    }
    const language = str(args.language);
    if (language !== undefined) request.language = language;
    const parsePatterns = (value: unknown): string[] | undefined => {
      if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter((item) => item !== "");
      if (Array.isArray(value)) return value.map(String);
      return undefined;
    };
    const include = parsePatterns(args.include_patterns);
    if (include !== undefined) request.include = include;
    const exclude = parsePatterns(args.exclude_patterns);
    if (exclude !== undefined) request.exclude = exclude;
    if (typeof args.use_gitignore === "boolean") request.use_gitignore = args.use_gitignore;
    const result = await this.options.service.generate(request, signal);
    return textResult({
      status: "success",
      output_dir: result.output_dir,
      files_generated: result.files_generated,
      file_count: result.files_generated.length,
    });
  }

  private async getModuleTree(args: Record<string, unknown>): Promise<McpToolResult> {
    const repoPath = str(args.repo_path);
    if (!repoPath) throw new McpInvalidParamsError("repo_path is required");
    const outputDir = str(args.output_dir) === undefined
      ? joinPath(resolvePath(repoPath), "docs")
      : isAbsolutePath(str(args.output_dir)!) ? str(args.output_dir)! : resolvePath(repoPath, str(args.output_dir)!);
    const treePath = joinPath(outputDir, "module_tree.json");
    if (!(await this.options.files.isFile(treePath))) {
      return jsonError(`Module tree not found at ${treePath}. Run 'codewiki generate' first.`);
    }
    const tree = await readJsonFile<ModuleTree>(this.options.files, treePath) ?? {};
    const lines: string[] = [];
    const summarize = (nodes: ModuleTree, depth: number): void => {
      for (const [name, node] of Object.entries(nodes)) {
        const children = Object.keys(node.children ?? {});
        lines.push(`${"  ".repeat(depth)}- ${name} (${(node.components ?? []).length} components, ${children.length} children)`);
        if (children.length > 0) summarize(node.children, depth + 1);
      }
    };
    summarize(tree, 0);
    return textResult({ status: "success", module_tree_path: treePath, total_modules: Object.keys(tree).length, tree_summary: lines.join("\n") });
  }
}
