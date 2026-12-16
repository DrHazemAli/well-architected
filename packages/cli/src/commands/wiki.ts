import { resolve } from "node:path";

import {
  DEFAULT_UPDATE_RUNG,
  InputError,
  UPDATE_RUNGS,
  UsageError,
  type WikiDocType,
  type WikiService,
} from "@well-architected/core";
import { parseOptions, type FlagSpec } from "./options.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG, PROVIDER_FLAGS, providerOverrides } from "./types.js";

const GENERATE_FLAGS: readonly FlagSpec[] = [
  JSON_FLAG,
  { name: "output", short: "o", type: "string", description: "Documentation output directory", valueName: "dir" },
  { name: "update", type: "boolean", description: "Refresh existing documentation incrementally" },
  { name: "update-rung", type: "string", choices: [...UPDATE_RUNGS], description: "Updater ablation rung", valueName: "rung", default: DEFAULT_UPDATE_RUNG },
  { name: "cluster-model", type: "string", description: "Model for module clustering (defaults to --model)", valueName: "id" },
  { name: "compare-to", type: "string", description: "Base commit for an incremental update", valueName: "ref" },
  { name: "layout", type: "string", choices: ["hierarchical", "flat"], description: "Page layout", valueName: "layout" },
  { name: "language", type: "string", description: "Documentation language", valueName: "lang" },
  { name: "include", type: "list", description: "File pattern to include; repeatable", valueName: "glob" },
  { name: "exclude", type: "list", description: "Directory or file pattern to exclude; repeatable", valueName: "pattern" },
  { name: "focus", type: "list", description: "Path or module to emphasize; repeatable", valueName: "path" },
  { name: "doc-type", type: "string", choices: ["api", "architecture", "user-guide", "developer"], description: "Documentation emphasis", valueName: "type" },
  { name: "instructions", type: "string", description: "Free-form instructions for the documentation agent", valueName: "text" },
  { name: "use-gitignore", type: "boolean", description: "Respect .gitignore files" },
  { name: "no-gitignore", type: "boolean", description: "Ignore .gitignore files" },
  { name: "artifacts", type: "boolean", description: "Document build, CI, configuration and schema artifacts" },
  { name: "no-artifacts", type: "boolean", description: "Disable artifact documentation" },
  { name: "with-prose", type: "boolean", description: "Include README and docs prose as artifact input" },
  { name: "artifact-token-budget", type: "number", description: "Token budget for artifact content", valueName: "N" },
  { name: "artifact-exclude", type: "list", description: "Artifact path/name to exclude; repeatable", valueName: "pattern" },
  { name: "max-tokens", type: "number", description: "Maximum output tokens per model response", valueName: "N" },
  { name: "min-token-per-module", type: "number", description: "Minimum code tokens per standalone module", valueName: "N" },
  { name: "max-token-per-module", type: "number", description: "Token threshold that triggers clustering", valueName: "N" },
  { name: "max-token-per-leaf-module", type: "number", description: "Base token threshold for delegation", valueName: "N" },
  { name: "max-depth", type: "number", description: "Maximum module hierarchy depth", valueName: "N" },
  { name: "request-limit", type: "number", description: "Maximum agent requests per module", valueName: "N" },
  { name: "agent-retries", type: "number", description: "Retries for agent tool calls", valueName: "N" },
  { name: "github-pages", type: "boolean", description: "Write a static HTML viewer into the output directory" },
  { name: "techdocs", type: "boolean", description: "Export a Backstage TechDocs project after generation" },
  { name: "techdocs-dir", type: "string", description: "TechDocs output directory", valueName: "dir" },
  { name: "tau-full", type: "number", description: "Active-module ratio that forces a full rebuild", valueName: "FLOAT" },
  { name: "tau-tree", type: "number", description: "Structural-change ratio that forces a full rebuild", valueName: "FLOAT" },
  { name: "tau-ren", type: "number", description: "Rename similarity threshold", valueName: "FLOAT" },
  { name: "tau-nb", type: "number", description: "Neighbour-majority routing threshold", valueName: "FLOAT" },
  { name: "tau-grow", type: "number", description: "Module-growth re-clustering threshold", valueName: "FLOAT" },
  { name: "k-hop", type: "number", description: "Dependency hops for upstream interface propagation", valueName: "N" },
  { name: "max-diff-tokens", type: "number", description: "Maximum tokens per change diff", valueName: "N" },
  { name: "no-ownership-closure", type: "boolean", description: "Disable ownership-closure activation" },
  ...PROVIDER_FLAGS,
];

export class WikiGenerateCommand implements Command {
  readonly path = ["wiki", "generate"] as const;
  readonly summary = "Build or incrementally update repository-level Wiki documentation.";
  readonly usage = "wa wiki generate [--output DIR] [--update] [--update-rung 0|1|2|3|3b] [--json] [provider options]";
  readonly flags: readonly FlagSpec[] = GENERATE_FLAGS;

  constructor(private readonly wiki: WikiService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const request: import("@well-architected/core").WikiGenerateRequest = { cwd: execution.cwd };
    const output = options.string("output");
    if (output !== undefined) request.output = output;
    const update = options.boolean("update");
    request.update = update || options.has("compare-to");
    const compareTo = options.string("compare-to");
    if (compareTo !== undefined) request.compareTo = compareTo;
    const updateRung = options.string("update-rung");
    if (updateRung !== undefined) request.updateRung = updateRung;
    const clusterModel = options.string("cluster-model");
    if (clusterModel !== undefined) request.cluster_model = clusterModel;
    const layout = options.string("layout");
    if (layout === "flat" || layout === "hierarchical") request.layout = layout;
    const language = options.string("language");
    if (language !== undefined) request.language = language;
    const include = options.list("include");
    if (include.length > 0) request.include = [...include];
    const exclude = options.list("exclude");
    if (exclude.length > 0) request.exclude = [...exclude];
    const focus = options.list("focus");
    if (focus.length > 0) request.focus = [...focus];
    const docType = options.string("doc-type");
    if (docType !== undefined) request.doc_type = docType as WikiDocType;
    const instructions = options.string("instructions");
    if (instructions !== undefined) request.instructions = instructions;
    if (options.boolean("no-gitignore")) request.use_gitignore = false;
    else if (options.boolean("use-gitignore")) request.use_gitignore = true;
    if (options.boolean("no-artifacts")) request.artifacts_enabled = false;
    else if (options.boolean("artifacts")) request.artifacts_enabled = true;
    if (options.boolean("with-prose")) request.with_prose = true;
    const budget = options.number("artifact-token-budget");
    if (budget !== undefined) request.artifact_token_budget = budget;
    const artifactExclude = options.list("artifact-exclude");
    if (artifactExclude.length > 0) request.artifact_exclude = [...artifactExclude];
    const maxTokens = options.number("max-tokens");
    if (maxTokens !== undefined) request.max_tokens = maxTokens;
    const minTokens = options.number("min-token-per-module");
    if (minTokens !== undefined) request.min_token_per_module = minTokens;
    const maxModule = options.number("max-token-per-module");
    if (maxModule !== undefined) request.max_token_per_module = maxModule;
    const maxLeaf = options.number("max-token-per-leaf-module");
    if (maxLeaf !== undefined) request.max_token_per_leaf_module = maxLeaf;
    const maxDepth = options.number("max-depth");
    if (maxDepth !== undefined) request.max_depth = maxDepth;
    const requestLimit = options.number("request-limit");
    if (requestLimit !== undefined) request.request_limit = requestLimit;
    const retries = options.number("agent-retries");
    if (retries !== undefined) request.agent_retries = retries;
    if (options.boolean("github-pages")) request.githubPages = true;
    if (options.boolean("techdocs")) request.techdocs = true;
    const techdocsDir = options.string("techdocs-dir");
    if (techdocsDir !== undefined) request.techdocsDir = techdocsDir;
    const tauFull = options.number("tau-full");
    if (tauFull !== undefined) request.tauFull = tauFull;
    const tauTree = options.number("tau-tree");
    if (tauTree !== undefined) request.tauTree = tauTree;
    const tauRen = options.number("tau-ren");
    if (tauRen !== undefined) request.tauRen = tauRen;
    const tauNb = options.number("tau-nb");
    if (tauNb !== undefined) request.tauNb = tauNb;
    const tauGrow = options.number("tau-grow");
    if (tauGrow !== undefined) request.tauGrow = tauGrow;
    const kHop = options.number("k-hop");
    if (kHop !== undefined) request.kHop = kHop;
    const maxDiff = options.number("max-diff-tokens");
    if (maxDiff !== undefined) request.maxDiffTokens = maxDiff;
    if (options.boolean("no-ownership-closure")) request.useOwnershipClosure = false;
    const overrides = providerOverrides(options);
    if (overrides !== undefined) request.providerOverrides = overrides;

    const result = await this.wiki.generate(request, execution.signal);
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, tool: "wiki-generate", ...result });
    } else {
      execution.output.writeLine(`Wiki generated in ${result.output_dir}`);
      execution.output.writeLine(`${result.module_count} module(s), ${result.components} component(s), ${result.leaf_nodes} leaf node(s)`);
      if (result.update_record) execution.output.writeLine(`Update outcome: ${result.update_record.outcome}`);
      if (result.html_path) execution.output.writeLine(`HTML viewer: ${result.html_path}`);
      if (result.techdocs) execution.output.writeLine(`TechDocs: ${result.techdocs.out_dir} (${result.techdocs.pages} pages)`);
    }
    return 0;
  }
}

export class WikiAnalyzeCommand implements Command {
  readonly path = ["wiki", "analyze"] as const;
  readonly summary = "Analyze a repository into the Wiki dependency graph without writing documentation.";
  readonly usage = "wa wiki analyze [--output DIR] [--no-artifacts] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "output", short: "o", type: "string", description: "Output directory used for change detection", valueName: "dir" },
    { name: "no-artifacts", type: "boolean", description: "Disable artifact analysis" },
    { name: "use-gitignore", type: "boolean", description: "Respect .gitignore" },
    { name: "no-gitignore", type: "boolean", description: "Ignore .gitignore" },
  ];

  constructor(private readonly wiki: WikiService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const request: import("@well-architected/core").WikiGenerateRequest = { cwd: execution.cwd };
    const output = options.string("output");
    if (output !== undefined) request.output = output;
    if (options.boolean("no-artifacts")) request.artifacts_enabled = false;
    if (options.boolean("no-gitignore")) request.use_gitignore = false;
    else if (options.boolean("use-gitignore")) request.use_gitignore = true;
    const result = await this.wiki.analyze(request);
    const payload = {
      schema_version: 1,
      tool: "wiki-analyze",
      repo_root: result.repoRoot,
      output_dir: result.outputDir,
      components: Object.keys(result.graph.components).length,
      leaf_nodes: result.graph.leaf_nodes.length,
      relationships: result.graph.relationships.length,
      artifact_index: result.graph.artifact_index ?? null,
      changes: result.changes,
    };
    if (options.boolean("json")) execution.output.json(payload);
    else {
      execution.output.writeLine(`Analyzed ${payload.repo_root}: ${payload.components} components, ${payload.leaf_nodes} leaf nodes, ${payload.relationships} relationships`);
      if (payload.changes) execution.output.writeLine(`Changes: ${payload.changes.hint ?? payload.changes.message ?? ""}`);
    }
    return 0;
  }
}

export class WikiTechDocsCommand implements Command {
  readonly path = ["wiki", "techdocs"] as const;
  readonly summary = "Export generated Wiki docs as a Backstage TechDocs (MkDocs) project.";
  readonly usage = "wa wiki techdocs [docs] [out] [--site-name NAME] [--repo-url URL] [--source-url-template TEMPLATE] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "site-name", type: "string", description: "MkDocs site name", valueName: "name" },
    { name: "repo-url", type: "string", description: "Repository URL for source links", valueName: "url" },
    { name: "source-url-template", type: "string", description: "Template with {repo}, {ref}, {path}", valueName: "template" },
  ];

  constructor(private readonly wiki: WikiService) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 0, maxPositionals: 2 });
    const docsDir = resolve(execution.cwd, options.positionals[0] ?? "docs");
    const outDir = resolve(execution.cwd, options.positionals[1] ?? "techdocs");
    const siteName = options.string("site-name");
    const repoUrl = options.string("repo-url");
    const sourceUrlTemplate = options.string("source-url-template");
    try {
      const result = await this.wiki.exportTechDocs(docsDir, outDir, {
        ...(siteName === undefined ? {} : { siteName }),
        ...(repoUrl === undefined ? {} : { repoUrl }),
        ...(sourceUrlTemplate === undefined ? {} : { sourceUrlTemplate }),
      });
      if (options.boolean("json")) execution.output.json({ schema_version: 1, ...result });
      else {
        execution.output.writeLine(`Wrote ${result.pages} TechDocs pages to ${result.out_dir}`);
        execution.output.writeLine("  Build it:");
        const etag = result.commit ? ` --etag ${result.commit}` : "";
        execution.output.writeLine(`    techdocs-cli generate --source-dir ${result.out_dir}${etag}`);
        execution.output.writeLine("  Or point the catalog entity at it (catalog-info.yaml):");
        const baseName = result.out_dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "techdocs";
        execution.output.writeLine(`    backstage.io/techdocs-ref: dir:./${baseName}`);
      }
      return 0;
    } catch (error) {
      throw error instanceof InputError ? error : new UsageError(error instanceof Error ? error.message : String(error));
    }
  }
}

export type WikiMcpLauncher = (execution: CommandExecution) => Promise<void>;

export class WikiMcpCommand implements Command {
  readonly path = ["wiki", "mcp"] as const;
  readonly summary = "Run the repository-level Wiki toolset as a stdio MCP server.";
  readonly usage = "wa wiki mcp";
  readonly flags: readonly FlagSpec[] = [];

  constructor(private readonly launch: WikiMcpLauncher) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    parseOptions(argv, { flags: this.flags, allowPositionals: false });
    await this.launch(execution);
    return 0;
  }
}
