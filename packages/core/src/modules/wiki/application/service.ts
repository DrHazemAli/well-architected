import { normalizeUpdateSummary } from "../domain/schema.js";
import { DEFAULT_UPDATE_RUNG } from "../domain/types.js";
import { InputError } from "../../../kernel/errors.js";
import { isRecord } from "../../../kernel/values.js";
import type { Clock } from "../../../kernel/clock.js";
import type { FileStore } from "../../../kernel/files.js";
import { isAbsolutePath, joinPath, relativePosixPath, resolvePath } from "../../../kernel/paths.js";
import type { Environment } from "../../../platform/environment.js";
import type { GitRepository } from "../../../platform/git.js";
import type { ModelOverrides } from "../../../platform/modelConfig.js";
import type { ModelProviderRegistry, ModelTurnRequest, ModelTurnResponse } from "../../../platform/model.js";
import type { ProcessRunner } from "../../../platform/process.js";
import type { ConfigService } from "../../../platform/config/ConfigService.js";
import type { ModelConfigService } from "../../../platform/config/ModelConfigService.js";
import { summarizeUsage, type UsageAccountingService, type UsageEntry } from "../../../platform/usage/accounting.js";
import type {
  GraphDiff,
  ModuleTree,
  UpdateOptions,
  UpdateRecordData,
  UpdateSummary,
  WikiGenerationMetadata,
  WikiGenerationResult,
  WikiNode,
  WikiOptions,
} from "../domain/types.js";
import { diffChangedIds, diffCounts, diffGraphs } from "../domain/diff.js";
import { commonPath, copyTree, iterTreePaths, moduleAt, validateModuleFileCoverage } from "../domain/graph.js";
import { docRelpaths, moduleDocRelpath, normalizeLayout, OVERVIEW_FILENAME, OVERVIEW_STEM, rewritePageLinks } from "../domain/layout.js";
import { formatLanguageDirective, normalizeLanguage, resolveUpdateLanguage } from "../domain/language.js";
import { DEFAULT_WIKI_OUTPUT_DIR, WIKI_DEFAULTS, parseWikiSettings, type WikiSettings } from "./config.js";
import { dedupeModuleTreeNames } from "../domain/naming.js";
import { buildWikiGraph, type BuiltGraph } from "./repository.js";
import { clusterModules, deleteClusteringBatchCache, ensureArtifactModuleWithOptions, superGroupModules } from "./clustering.js";
import { generateDocumentation, type WikiLlm } from "./generation.js";
import { generateHtmlViewer, generateTechDocs, normalizeRepoUrl } from "./export.js";
import {
  ARTIFACT_INDEX_FILENAME,
  DEPENDENCY_GRAPHS_DIR,
  FIRST_MODULE_TREE_FILENAME,
  METADATA_FILENAME,
  MODULE_TREE_FILENAME,
  TEMP_DIR,
  UPDATE_RECORD_FILENAME,
  docsLayout,
  ensureDir,
  changedPages,
  listDocFiles,
  loadModuleTree,
  organizeDocs,
  pageHashes,
  readJsonFile,
  readLayout,
  writeJsonFile,
} from "./docs.js";
import {
  graphFilePaths,
  loadGraph,
  pruneSupersededGraphs,
  saveGraph,
  snapshotOldGraph,
} from "./graphStore.js";
import { runIncrementalUpdate, updateOptionsFromRung } from "./updater.js";
import { buildReferenceIndex } from "./generation.js";
import { isWikiWorkspacePath } from "./sessions.js";

export interface WikiGenerateRequest extends Partial<WikiOptions> {
  cwd?: string;
  output?: string;
  updateRung?: string;
  compareTo?: string;
  githubPages?: boolean;
  techdocs?: boolean;
  techdocsDir?: string;
  providerOverrides?: ModelOverrides;
  tauRen?: number;
  tauNb?: number;
  tauGrow?: number;
  tauFull?: number;
  tauTree?: number;
  kHop?: number;
  maxDiffTokens?: number;
  useOwnershipClosure?: boolean;
}

export interface WikiServiceDeps {
  files: FileStore;
  git: GitRepository;
  env: Environment;
  clock: Clock;
  runner: ProcessRunner;
  providers: ModelProviderRegistry;
  modelConfig: ModelConfigService;
  config: ConfigService;
  usageAccounting?: UsageAccountingService;
  version?: string;
}

export interface WikiAnalysisResult {
  repoRoot: string;
  outputDir: string;
  graph: BuiltGraph;
  metadata: Record<string, unknown> | null;
  tree: ModuleTree;
  changes: import("../domain/types.js").WikiSessionChange | null;
}

export class WikiService {
  private readonly version: string;
  constructor(private readonly deps: WikiServiceDeps) {
    this.version = deps.version ?? "1.0.2";
  }

  private async resolveRoot(cwd: string, _signal?: AbortSignal): Promise<string> {
    const resolved = isAbsolutePath(cwd) ? resolvePath(cwd) : resolvePath(this.deps.env.cwd(), cwd);
    try {
      const stat = await this.deps.files.stat(resolved);
      if (stat.isDirectory) return resolved;
    } catch { /* fall through */ }
    try {
      return await this.deps.git.root(resolved, _signal);
    } catch {
      return resolved;
    }
  }

  private async settings(cwd: string): Promise<WikiSettings> {
    try {
      const loaded = await this.deps.config.load(cwd);
      const raw = loaded.sections.wiki;
      return raw === undefined ? {} : parseWikiSettings(raw, "wiki", []);
    } catch (error) {
      if (error instanceof InputError && error.code === "invalid-config") throw error;
      return {};
    }
  }

  private resolveOptions(request: WikiGenerateRequest, config: WikiSettings, repoRoot: string): WikiOptions {
    const outputRaw = request.output ?? request.output_dir ?? config.output_dir ?? DEFAULT_WIKI_OUTPUT_DIR;
    const cwd = request.cwd ?? this.deps.env.cwd();
    const outputDir = isAbsolutePath(outputRaw) ? resolvePath(outputRaw) : resolvePath(cwd, outputRaw);
    const include = request.include ?? config.include;
    const exclude = request.exclude ?? config.exclude;
    const focus = request.focus ?? config.focus;
    const language = normalizeLanguage(request.language ?? config.language ?? null);
    const layout = normalizeLayout(request.layout ?? config.layout);
    const instructions = request.instructions ?? config.instructions;
    const docType = request.doc_type ?? config.doc_type;
    return {
      repo_path: repoRoot,
      output_dir: outputDir,
      ...(include === undefined ? {} : { include }),
      ...(exclude === undefined ? {} : { exclude }),
      ...(focus === undefined ? {} : { focus }),
      ...(docType === undefined ? {} : { doc_type: docType }),
      ...(instructions === undefined ? {} : { instructions }),
      ...(language === null ? {} : { language }),
      use_gitignore: request.use_gitignore ?? config.use_gitignore ?? true,
      artifacts_enabled: request.artifacts_enabled ?? config.artifacts ?? true,
      artifact_token_budget: request.artifact_token_budget ?? config.artifact_token_budget ?? WIKI_DEFAULTS.artifactTokenBudget,
      with_prose: request.with_prose ?? config.with_prose ?? false,
      ...(request.artifact_exclude !== undefined ? { artifact_exclude: request.artifact_exclude } : {}),
      layout,
      max_tokens: request.max_tokens ?? config.max_tokens ?? WIKI_DEFAULTS.maxTokens,
      min_token_per_module: request.min_token_per_module ?? config.min_token_per_module ?? WIKI_DEFAULTS.minTokenPerModule,
      max_token_per_module: request.max_token_per_module ?? config.max_token_per_module ?? WIKI_DEFAULTS.maxTokenPerModule,
      max_token_per_leaf_module: request.max_token_per_leaf_module ?? config.max_token_per_leaf_module ?? WIKI_DEFAULTS.maxTokenPerLeafModule,
      max_depth: request.max_depth ?? config.max_depth ?? WIKI_DEFAULTS.maxDepth,
      request_limit: request.request_limit ?? config.request_limit ?? WIKI_DEFAULTS.requestLimit,
      agent_retries: request.agent_retries ?? config.agent_retries ?? WIKI_DEFAULTS.agentRetries,
      prompt_caching: request.prompt_caching ?? true,
      update: request.update ?? (request.compareTo !== undefined),
      ...(request.cluster_model !== undefined
        ? { cluster_model: request.cluster_model }
        : config.cluster_model !== undefined ? { cluster_model: config.cluster_model } : {}),
      ...(request.update_options === undefined ? {} : { update_options: request.update_options }),
      ...(request.commit_id === undefined ? {} : { commit_id: request.commit_id }),
    };
  }

  private updateOptions(options: WikiOptions, request: WikiGenerateRequest): UpdateOptions {
    if (options.update_options) return options.update_options;
    const overrides: Partial<UpdateOptions> = {
      ...(request.tauRen === undefined ? {} : { tau_ren: request.tauRen }),
      ...(request.tauNb === undefined ? {} : { tau_nb: request.tauNb }),
      ...(request.tauGrow === undefined ? {} : { tau_grow: request.tauGrow }),
      ...(request.tauFull === undefined ? {} : { tau_full: request.tauFull }),
      ...(request.tauTree === undefined ? {} : { tau_tree: request.tauTree }),
      ...(request.kHop === undefined ? {} : { k_hop: request.kHop }),
      ...(request.maxDiffTokens === undefined ? {} : { max_diff_tokens: request.maxDiffTokens }),
      ...(request.useOwnershipClosure === undefined ? {} : { use_ownership_closure: request.useOwnershipClosure }),
    };
    try {
      return updateOptionsFromRung(request.updateRung ?? DEFAULT_UPDATE_RUNG, overrides);
    } catch (error) {
      throw new InputError("wiki-update-rung", error instanceof Error ? error.message : String(error));
    }
  }

  private async makeLlm(options: WikiOptions, overrides: ModelOverrides | undefined, repoRoot: string): Promise<WikiLlm | undefined> {
    let selection;
    try {
      selection = await this.deps.modelConfig.resolve(overrides, this.deps.env, repoRoot);
    } catch {
      return undefined;
    }
    if (selection === undefined) return undefined;
    let provider;
    try {
      provider = this.deps.providers.create({ ...selection, projectRoot: repoRoot });
    } catch {
      return undefined;
    }
    const completeWith = (target: typeof provider) => async (prompt: string, system?: string, signal?: AbortSignal): Promise<string | null> => {
      const response = await target.complete(
        {
          prompt,
          ...(system === undefined ? {} : { system }),
          maxTokens: options.max_tokens,
          temperature: 0,
          promptCache: options.prompt_caching ? "auto" : "off",
        },
        signal,
      );
      return response.text;
    };
    const wrapped: WikiLlm = {
      provider: provider.id,
      model: provider.model,
      complete: completeWith(provider),
    };
    const turn = (provider as { turn?: (request: ModelTurnRequest, signal?: AbortSignal) => Promise<ModelTurnResponse> }).turn;
    if (typeof turn === "function") {
      wrapped.turn = async (request, signal) => turn.call(provider, request, signal);
    }
    const clusterModel = options.cluster_model?.trim();
    if (clusterModel && clusterModel !== provider.model) {
      try {
        const clusterProvider = this.deps.providers.create({ ...selection, model: clusterModel, projectRoot: repoRoot });
        wrapped.clusterProvider = clusterProvider.id;
        wrapped.clusterModel = clusterProvider.model;
        wrapped.clusterComplete = completeWith(clusterProvider as typeof provider);
      } catch {
        // Provider/model unavailable: fall back to the main model role.
      }
    }
    return wrapped;
  }

  private promptAddition(options: WikiOptions): string {
    const parts: string[] = [];
    const directive = formatLanguageDirective(options.language);
    if (directive) parts.push(directive);
    if (options.doc_type) {
      const map: Record<string, string> = {
        api: "Focus on public APIs, contracts, examples and integration.",
        architecture: "Focus on system structure, boundaries, decisions, data flow and trade-offs.",
        "user-guide": "Focus on user workflows, setup and practical examples.",
        developer: "Focus on contributing, architecture internals, testing and extension points.",
      };
      parts.push(map[options.doc_type] ?? options.doc_type);
    }
    if (options.focus && options.focus.length > 0) parts.push(`Prioritize detail for: ${options.focus.join(", ")}.`);
    if (options.instructions) parts.push(`Additional instructions: ${options.instructions}`);
    return parts.join("\n");
  }

  private async usageEntries(): Promise<UsageEntry[]> {
    if (!this.deps.usageAccounting) return [];
    try {
      return await this.deps.usageAccounting.entries();
    } catch {
      return [];
    }
  }

  private usageReport(before: readonly UsageEntry[], after: readonly UsageEntry[]): Record<string, unknown> {
    const beforeIds = new Set(before.map((entry) => entry.entry_id));
    const entries = after.filter((entry) => !beforeIds.has(entry.entry_id));
    const summary = summarizeUsage(entries);
    const unpriced = entries.filter((entry) => entry.cost_usd === null).map((entry) => `${entry.provider}/${entry.model}`);
    return {
      schema_version: 2,
      scope: "this run only (pages resumed from disk cost nothing)",
      currency: "USD",
      cost_status: summary.unpricedEntries === 0 ? (entries.length === 0 ? "unknown" : "complete") : entries.some((entry) => entry.cost_usd !== null) ? "partial" : "unknown",
      n_calls: summary.entries,
      totals: {
        input_tokens: summary.inputTokens,
        output_tokens: summary.outputTokens,
        cache_read_tokens: summary.cacheReadTokens,
        cache_write_tokens: summary.cacheWriteTokens,
        requests: summary.requests,
        cost_usd: summary.costUsd,
      },
      by_provider: summary.byProvider,
      unpriced_models: [...new Set(unpriced)].sort(),
      entries,
    };
  }

  private async writeMetadata(docsDir: string, metadata: WikiGenerationMetadata, extra: { last_update?: UpdateSummary; previous_docs?: string; prior_history?: readonly unknown[] } = {}): Promise<WikiGenerationMetadata> {
    const path = joinPath(docsDir, METADATA_FILENAME);
    const existing = await readJsonFile<unknown>(this.deps.files, path);
    const merged: Record<string, unknown> = isRecord(existing) ? { ...existing } : {};
    const existingInfo = isRecord(merged.generation_info) ? merged.generation_info : {};
    const generationInfo = { ...existingInfo, ...metadata.generation_info } as WikiGenerationMetadata["generation_info"];
    merged.generation_info = generationInfo;
    merged.statistics = metadata.statistics;
    merged.files_generated = metadata.files_generated;
    merged.usage = metadata.usage;
    const result: WikiGenerationMetadata = {
      generation_info: generationInfo,
      statistics: metadata.statistics,
      files_generated: metadata.files_generated,
      usage: metadata.usage,
    };
    if (extra.previous_docs) {
      merged.previous_docs = extra.previous_docs;
    }
    if (typeof merged.previous_docs === "string" && merged.previous_docs !== "") result.previous_docs = merged.previous_docs;
    const history = Array.isArray(merged.update_history) ? [...merged.update_history] : [...(extra.prior_history ?? [])];
    if (extra.last_update) {
      merged.last_update = extra.last_update;
      result.last_update = extra.last_update;
      const runId = extra.last_update.run_id;
      const existingIndex = history.findIndex((item) => isRecord(item) && item.run_id === runId);
      if (existingIndex >= 0) history[existingIndex] = extra.last_update;
      else history.push(extra.last_update);
      merged.update_history = history;
      result.update_history = history as NonNullable<WikiGenerationMetadata["update_history"]>;
    } else if (extra.prior_history && extra.prior_history.length > 0) {
      merged.update_history = history;
    }
    if (!extra.last_update) {
      const previousLastUpdate = normalizeUpdateSummary(merged.last_update);
      if (previousLastUpdate) result.last_update = previousLastUpdate;
    }
    if (Array.isArray(merged.update_history)) {
      result.update_history = merged.update_history as NonNullable<WikiGenerationMetadata["update_history"]>;
    }
    await writeJsonFile(this.deps.files, path, merged);
    return result;
  }

  async analyze(request: WikiGenerateRequest = {}): Promise<WikiAnalysisResult> {
    const cwd = request.cwd ?? this.deps.env.cwd();
    const repoRoot = await this.resolveRoot(cwd);
    const config = await this.settings(cwd);
    const output = request.output ?? request.output_dir;
    const options = this.resolveOptions({ ...request, ...(output === undefined ? {} : { output }) }, config, repoRoot);
    const graph = await buildWikiGraph(this.deps.files, repoRoot, options);
    const metadata = await readJsonFile<Record<string, unknown>>(this.deps.files, joinPath(options.output_dir, METADATA_FILENAME));
    const tree = await loadModuleTree(this.deps.files, options.output_dir);
    const changes = await this.detectChanges(repoRoot, options.output_dir, graph, metadata, tree);
    return { repoRoot, outputDir: options.output_dir, graph, metadata, tree, changes };
  }

  private async detectChanges(
    repoRoot: string,
    outputDir: string,
    graph: BuiltGraph,
    metadata: Record<string, unknown> | null,
    tree: ModuleTree,
  ): Promise<import("../domain/types.js").WikiSessionChange | null> {
    if (metadata === null) return null;
    const info = metadata.generation_info;
    if (typeof info !== "object" || info === null) return null;
    const timestamp = (info as Record<string, unknown>).timestamp;
    const changed = new Set<string>();
    let method: "git" | "mtime" = "mtime";
    const outputRel = (() => {
      try {
        const rel = relativePosixPath(resolvePath(repoRoot), resolvePath(outputDir));
        return rel === "." ? "" : rel;
      } catch { return ""; }
    })();
    let subpath = "";
    try {
      const commit = (info as Record<string, unknown>).commit_id;
      if (typeof commit === "string" && commit !== "") {
        const topResult = await this.deps.runner.run({ command: "git", args: ["-C", repoRoot, "rev-parse", "--show-toplevel"] });
        const top = topResult.exitCode === 0 ? topResult.stdout.trim() : "";
        if (top !== "") {
          const rel = relativePosixPath(resolvePath(top), resolvePath(repoRoot));
          subpath = rel === "." ? "" : rel;
        }
        const diff = await this.deps.runner.run({
          command: "git",
          args: ["-C", repoRoot, "diff", "--name-only", "--relative", `${commit}..HEAD`],
        });
        if (diff.exitCode === 0) {
          method = "git";
          const decodePath = (raw: string): string => {
            let text = raw.trim();
            if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
              text = text.slice(1, -1)
                .replace(/\\([0-7]{3})/g, (_match, octal: string) => String.fromCharCode(Number.parseInt(octal, 8)))
                .replace(/\\(["\\])/g, "$1");
            }
            return text;
          };
          const normalize = (raw: string): string | null => {
            let input = raw.trim();
            const renameArrow = input.lastIndexOf(" -> ");
            if (renameArrow >= 0) input = input.slice(renameArrow + 4);
            const cleaned = decodePath(input);
            if (cleaned === "") return null;
            let path = cleaned.replaceAll("\\", "/");
            if (subpath !== "") {
              if (path.startsWith(`${subpath}/`)) path = path.slice(subpath.length + 1);
              else if (path === subpath) return null;
              // `git status` paths may already be relative to repoRoot.
            }
            if (isWikiWorkspacePath(path)) return null;
            if (outputRel !== "" && (path === outputRel || path.startsWith(`${outputRel}/`))) return null;
            return path;
          };
          for (const line of diff.stdout.split("\n")) {
            const path = normalize(line);
            if (path !== null) changed.add(path);
          }
          const status = await this.deps.runner.run({
            command: "git",
            args: ["-C", repoRoot, "status", "--porcelain=v1", "--untracked-files=all"],
          });
          if (status.exitCode === 0) {
            for (const line of status.stdout.split("\n")) {
              if (line.length < 4) continue;
              let raw = line.slice(3);
              if (raw.includes(" -> ")) raw = raw.slice(raw.indexOf(" -> ") + 4);
              const path = normalize(raw);
              if (path !== null) changed.add(path);
            }
          }
        }
      }
    } catch {
      method = "mtime";
    }
    if (method === "mtime" && typeof timestamp === "string") {
      const since = Date.parse(timestamp);
      if (Number.isFinite(since)) {
        for (const file of graph.files) {
          const stat = await this.deps.files.stat(joinPath(repoRoot, file.relative_path)).catch(() => null);
          if (stat && stat.mtimeMs > since) changed.add(file.relative_path);
        }
      }
    }
    const changedFiles = [...changed].filter((path) => {
      if (path === "" || isWikiWorkspacePath(path)) return false;
      if (outputRel !== "" && (path === outputRel || path.startsWith(`${outputRel}/`))) return false;
      return true;
    }).sort();
    if (changedFiles.length === 0) {
      return { has_previous: true, no_changes: true, method, message: "No changes detected since last generation. Documentation is up to date." };
    }
    const affected = new Set<string>();
    const cascade = new Set<string>();
    const changedSet = new Set(changedFiles);
    const changedAncestors = new Set<string>();
    const changedSuffixes = new Set<string>();
    for (const changedFile of changedFiles) {
      let prefix = changedFile;
      for (;;) {
        changedAncestors.add(prefix);
        const slash = prefix.lastIndexOf("/");
        if (slash < 0) break;
        prefix = prefix.slice(0, slash);
      }
      let slashIndex = changedFile.indexOf("/");
      while (slashIndex >= 0) {
        changedSuffixes.add(changedFile.slice(slashIndex + 1));
        slashIndex = changedFile.indexOf("/", slashIndex + 1);
      }
    }
    const changedFileCache = new Map<string, boolean>();
    const fileMatchesChanged = (file: string): boolean => {
      if (file === "") return false;
      const cached = changedFileCache.get(file);
      if (cached !== undefined) return cached;
      let matched = changedSet.has(file) || changedAncestors.has(file) || changedSuffixes.has(file);
      if (!matched) {
        let slashIndex = file.indexOf("/");
        while (slashIndex >= 0) {
          const suffix = file.slice(slashIndex + 1);
          if (changedSet.has(suffix)) { matched = true; break; }
          slashIndex = file.indexOf("/", slashIndex + 1);
        }
      }
      if (!matched) {
        let prefix = file;
        for (;;) {
          if (changedSet.has(prefix)) { matched = true; break; }
          const slash = prefix.lastIndexOf("/");
          if (slash < 0) break;
          prefix = prefix.slice(0, slash);
        }
      }
      changedFileCache.set(file, matched);
      return matched;
    };
    for (const entry of iterTreePaths(tree)) {
      const message = entry.info.components ?? [];
      if (message.some((id) => fileMatchesChanged(graph.components[id]?.relative_path ?? id.split("::")[0] ?? ""))) {
        affected.add(entry.path[entry.path.length - 1]!);
        for (let i = 1; i < entry.path.length; i += 1) cascade.add(entry.path[i - 1]!);
      }
    }
    if (affected.size > 0) cascade.add(OVERVIEW_STEM);
    const affectedSorted = [...affected].sort();
    const cascadeSorted = [...cascade].sort();
    return {
      has_previous: true,
      no_changes: false,
      method,
      changed_files: changedFiles,
      affected_modules: affectedSorted,
      cascade_modules: cascadeSorted,
      hint: `Only ${affectedSorted.length} module(s) need updating: ${affectedSorted.join(", ")}. Parent modules to refresh: ${cascadeSorted.join(", ")}. Use edit_doc_file for targeted updates, write_doc_file for new modules.`,
    };
  }

  private async detectOriginUrl(repoPath: string): Promise<string | undefined> {
    try {
      const result = await this.deps.runner.run({ command: "git", args: ["-C", repoPath, "remote", "get-url", "origin"] });
      if (result.exitCode === 0 && result.stdout.trim() !== "") return normalizeRepoUrl(result.stdout.trim());
    } catch { /* remote is optional */ }
    return undefined;
  }

  async generate(request: WikiGenerateRequest = {}, signal?: AbortSignal): Promise<WikiGenerationResult> {
    const cwd = request.cwd ?? this.deps.env.cwd();
    const repoRoot = await this.resolveRoot(cwd, signal);
    const config = await this.settings(cwd);
    let options = this.resolveOptions({ ...request, cwd }, config, repoRoot);
    const docsDir = options.output_dir;
    const metadataPath = joinPath(docsDir, METADATA_FILENAME);
    const treePath = joinPath(docsDir, MODULE_TREE_FILENAME);
    const hasExistingDocs = (await this.deps.files.isFile(metadataPath)) && (await this.deps.files.isFile(treePath));
    const updateRequested = options.update || request.compareTo !== undefined;
    if (updateRequested && hasExistingDocs) {
      const oldMeta = await readJsonFile<Record<string, unknown>>(this.deps.files, metadataPath);
      const oldInfo = oldMeta && typeof oldMeta.generation_info === "object" && oldMeta.generation_info !== null
        ? oldMeta.generation_info as Record<string, unknown>
        : null;
      const storedKnown = Boolean(oldInfo && Object.hasOwn(oldInfo, "language"));
      const storedLanguage = storedKnown
        ? normalizeLanguage(typeof oldInfo?.language === "string" ? oldInfo.language : null)
        : null;
      const requestedRaw = request.language ?? config.language;
      let effectiveLanguage: string | null;
      try {
        effectiveLanguage = resolveUpdateLanguage(storedLanguage, requestedRaw, storedKnown);
      } catch (error) {
        throw new InputError("wiki-language", error instanceof Error ? error.message : String(error));
      }
      const storedLayout = await readLayout(this.deps.files, docsDir);
      options = { ...options, layout: storedLayout };
      if (effectiveLanguage === null) {
        const { language: _removed, ...rest } = options;
        options = rest as WikiOptions;
      } else {
        options = { ...options, language: effectiveLanguage };
      }
    }
    const failureMetadataBefore = await readJsonFile<unknown>(this.deps.files, metadataPath);
    const failurePagesBefore = await pageHashes(this.deps.files, docsDir);
    const failureTreeBefore = await this.deps.files.isFile(treePath);
    let failureRecorded = false;
    try {
    const commitId = await this.deps.git.currentRevision(repoRoot, signal).catch(() => null);
    const optionsWithCommit: WikiOptions = { ...options, commit_id: commitId ?? null };
    await ensureDir(this.deps.files, joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR));
    const usageBefore = await this.usageEntries();
    const llm = await this.makeLlm(optionsWithCommit, request.providerOverrides, repoRoot);
    const graph = await buildWikiGraph(this.deps.files, repoRoot, optionsWithCommit);
    const paths = graphFilePaths(repoRoot, joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR));
    let updateRecord: UpdateRecordData | undefined;
    let priorHistory: unknown[] = [];
    let previousDocsDir: string | undefined;
    if (updateRequested && hasExistingDocs) {
      const oldMetadata = await readJsonFile<Record<string, unknown>>(this.deps.files, metadataPath);
      priorHistory = oldMetadata && Array.isArray(oldMetadata.update_history) ? oldMetadata.update_history as unknown[] : [];
      const previous = await snapshotOldGraph(this.deps.files, joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR), repoRoot);
      await saveGraph(this.deps.files, graph.components, paths.current);
      const oldCommitRaw = oldMetadata && typeof oldMetadata.generation_info === "object" && oldMetadata.generation_info !== null
        ? (oldMetadata.generation_info as Record<string, unknown>).commit_id
        : null;
      const oldCommit = typeof oldCommitRaw === "string" ? oldCommitRaw : null;
      const updateOptions = this.updateOptions(optionsWithCommit, request);
      const usageReport = async (): Promise<Record<string, unknown>> => this.usageReport(usageBefore, await this.usageEntries());
      const graphDir = joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR);
      const oldGraphPath = previous ?? joinPath(graphDir, "__missing_previous_dependency_graph__.json");
      const result = await runIncrementalUpdate({
        files: this.deps.files,
        clock: this.deps.clock,
        docsDir,
        layout: optionsWithCommit.layout,
        options: optionsWithCommit,
        updateOptions,
        oldGraphPath,
        newGraph: graph.components,
        leafNodes: graph.leaf_nodes,
        oldTree: await loadModuleTree(this.deps.files, docsDir),
        ...(llm === undefined ? {} : { llm }),
        revision: { old_commit: oldCommit, new_commit: request.compareTo ?? commitId, repo_path: repoRoot },
        customInstructions: this.promptAddition(optionsWithCommit),
        ...(signal === undefined ? {} : { signal }),
        retries: optionsWithCommit.agent_retries,
        usageReport,
        generatedRepoName: repoRoot.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "repo",
      });
      if (result.outcome === "incremental" || result.outcome === "no_change") {
        const diskTree = await loadModuleTree(this.deps.files, docsDir);
        const effectiveTree = Object.keys(diskTree).length > 0 ? result.tree : diskTree;
        const filesGenerated = [...new Set([
          ...Object.values(await listDocFiles(this.deps.files, docsDir, effectiveTree)),
          OVERVIEW_FILENAME, MODULE_TREE_FILENAME, FIRST_MODULE_TREE_FILENAME, METADATA_FILENAME,
        ])].sort();
        const usage = await usageReport();
        const summary = this.updateSummary(result.record, usage);
        const metadata = await this.writeMetadata(
          docsDir,
          this.buildMetadata(optionsWithCommit, repoRoot, commitId, graph, filesGenerated, usage, llm),
          { last_update: summary },
        );
        await pruneSupersededGraphs(this.deps.files, joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR), paths.current);
        return {
          output_dir: docsDir,
          files_generated: filesGenerated,
          module_count: Object.keys(diskTree).length,
          components: Object.keys(graph.components).length,
          leaf_nodes: graph.leaf_nodes.length,
          metadata,
          update_record: result.record,
          usage,
        };
      }
      updateRecord = result.record;
      previousDocsDir = await this.moveDocsAside(docsDir, commitId);
      updateRecord = { ...updateRecord, detector_notes: [...updateRecord.detector_notes, `previous docs moved to ${previousDocsDir}`] };
    }
    // Fresh/full generation.
    let tree: ModuleTree;
    const firstTreePath = joinPath(docsDir, FIRST_MODULE_TREE_FILENAME);
    const existingFirstTree = await readJsonFile<ModuleTree>(this.deps.files, firstTreePath);
    const existingTree = await readJsonFile<ModuleTree>(this.deps.files, treePath);
    let clusteredFresh = false;
    if (existingFirstTree && Object.keys(existingFirstTree).length > 0) {
      tree = existingTree && Object.keys(existingTree).length > 0 ? existingTree : existingFirstTree;
      if (!existingTree || Object.keys(existingTree).length === 0) await writeJsonFile(this.deps.files, treePath, tree);
    } else {
      clusteredFresh = true;
      const completer = llm ? async (prompt: string) => (llm.clusterComplete ? llm.clusterComplete(prompt) : llm.complete(prompt)) : undefined;
      let clustered = await clusterModules(graph.leaf_nodes, graph.components, optionsWithCommit, {
        files: this.deps.files,
        repo_path: repoRoot,
        ...(completer === undefined ? {} : { completer }),
      });
      if (Object.keys(clustered).length > 0) {
        clustered = await superGroupModules(clustered, { ...optionsWithCommit, min_modules_for_super_grouping: 3 }, completer);
        clustered = await ensureArtifactModuleWithOptions(clustered, graph.leaf_nodes, graph.components, optionsWithCommit.min_token_per_module);
        clustered = dedupeModuleTreeNames(clustered);
        validateModuleFileCoverage(clustered, graph.components);
      }
      tree = clustered;
      await writeJsonFile(this.deps.files, firstTreePath, tree);
      await writeJsonFile(this.deps.files, treePath, tree);
    }
    const docResult = await generateDocumentation({
      files: this.deps.files,
      clock: this.deps.clock,
      repoName: repoRoot.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "repo",
      docsDir,
      layout: optionsWithCommit.layout,
      options: optionsWithCommit,
      components: graph.components,
      leafNodes: graph.leaf_nodes,
      tree,
      ...(llm === undefined ? {} : { llm }),
      ...(signal === undefined ? {} : { signal }),
      customInstructions: this.promptAddition(optionsWithCommit),
      commitId,
      generatorVersion: this.version,
    });
    tree = docResult.tree;
    await ensureDir(this.deps.files, joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR));
    await saveGraph(this.deps.files, graph.components, paths.current);
    if (clusteredFresh) await deleteClusteringBatchCache(this.deps.files, docsDir).catch(() => undefined);
    if (graph.artifact_index) await writeJsonFile(this.deps.files, joinPath(docsDir, TEMP_DIR, ARTIFACT_INDEX_FILENAME), graph.artifact_index);
    await organizeDocs(this.deps.files, docsDir, optionsWithCommit.layout, tree);
    await buildReferenceIndex(this.deps.files, docsDir, graph.components, tree);
    const usage = this.usageReport(usageBefore, await this.usageEntries());
    const pageFiles = Object.values(await listDocFiles(this.deps.files, docsDir, tree));
    const filesGenerated = [...new Set([...pageFiles, OVERVIEW_FILENAME, MODULE_TREE_FILENAME, FIRST_MODULE_TREE_FILENAME, METADATA_FILENAME])].sort();
    const metadataBase = this.buildMetadata(optionsWithCommit, repoRoot, commitId, graph, filesGenerated, usage, llm);
    let metadata = await this.writeMetadata(docsDir, metadataBase);
    if (updateRecord !== undefined) {
      updateRecord = { ...updateRecord, usage_report: usage };
      const summary = this.updateSummary(updateRecord, usage);
      if (previousDocsDir !== undefined) summary.previous_docs = previousDocsDir;
      const recordToWrite: UpdateRecordData = {
        ...updateRecord,
        finished_at: this.deps.clock.now().toISOString(),
        wall_seconds: updateRecord.wall_seconds,
      };
      await writeJsonFile(this.deps.files, joinPath(docsDir, UPDATE_RECORD_FILENAME), recordToWrite);
      metadata = await this.writeMetadata(docsDir, metadataBase, {
        last_update: summary,
        ...(previousDocsDir === undefined ? {} : { previous_docs: previousDocsDir }),
        prior_history: priorHistory,
      });
      updateRecord = recordToWrite;
    }
    await pruneSupersededGraphs(this.deps.files, joinPath(docsDir, TEMP_DIR, DEPENDENCY_GRAPHS_DIR), paths.current);
    let htmlPath: string | undefined;
    if (request.githubPages) {
      const origin = await this.detectOriginUrl(repoRoot);
      htmlPath = await generateHtmlViewer(this.deps.files, {
        docsDir,
        title: repoRoot.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "Code Wiki",
        tree,
        ...(origin === undefined ? {} : { repositoryUrl: origin }),
      });
    }
    let techdocs;
    if (request.techdocs) {
      const techdocsDir = request.techdocsDir === undefined
        ? isAbsolutePath("techdocs") ? resolvePath("techdocs") : resolvePath(repoRoot, "techdocs")
        : isAbsolutePath(request.techdocsDir) ? resolvePath(request.techdocsDir) : resolvePath(repoRoot, request.techdocsDir);
      const metadataInfo = await readJsonFile<Record<string, unknown>>(this.deps.files, metadataPath);
      const info = metadataInfo && typeof metadataInfo.generation_info === "object" && metadataInfo.generation_info !== null
        ? metadataInfo.generation_info as Record<string, unknown> : {};
      const remoteRepo = typeof info.repo_path === "string" ? info.repo_path : repoRoot;
      techdocs = await generateTechDocs(this.deps.files, {
        docsDir,
        outDir: techdocsDir,
        tree,
        components: graph.components,
        detectRepoUrl: () => this.detectOriginUrl(remoteRepo),
      });
    }
    return {
      output_dir: docsDir,
      files_generated: filesGenerated,
      module_count: Object.keys(tree).length,
      components: Object.keys(graph.components).length,
      leaf_nodes: graph.leaf_nodes.length,
      metadata,
      ...(updateRecord === undefined ? {} : { update_record: updateRecord }),
      usage,
      ...(htmlPath === undefined ? {} : { html_path: htmlPath }),
      ...(techdocs === undefined ? {} : { techdocs }),
    };
    } catch (error) {
      if (!failureRecorded) {
        failureRecorded = true;
        await this.preserveFailureMetadata({
          docsDir,
          metadataPath,
          treePath,
          options,
          metadataBefore: failureMetadataBefore,
          beforePages: failurePagesBefore,
          beforeTreeExists: failureTreeBefore,
        });
      }
      throw error;
    }
  }

  private async preserveFailureMetadata(input: {
    docsDir: string;
    metadataPath: string;
    treePath: string;
    options: WikiOptions;
    metadataBefore: unknown;
    beforePages: ReadonlyMap<string, string>;
    beforeTreeExists: boolean;
  }): Promise<void> {
    try {
      const afterPages = await pageHashes(this.deps.files, input.docsDir);
      const changed = changedPages(input.beforePages, afterPages);
      const treeExists = await this.deps.files.isFile(input.treePath);
      const established = changed.size > 0
        || (input.beforePages.size === 0 && afterPages.size === 0 && treeExists && !input.beforeTreeExists);
      const metadata: Record<string, unknown> = isRecord(input.metadataBefore) ? { ...input.metadataBefore } : {};
      if (established) {
        const existingInfo = isRecord(metadata.generation_info) ? metadata.generation_info : {};
        const info: Record<string, unknown> = { ...existingInfo };
        if (!Object.hasOwn(info, "language")) info.language = input.options.language ?? null;
        if (!Object.hasOwn(info, "layout")) info.layout = input.options.layout;
        metadata.generation_info = info;
      }
      const existingUsage = isRecord(metadata.usage) ? metadata.usage : {};
      metadata.usage = { ...existingUsage, incomplete: true };
      await ensureDir(this.deps.files, input.docsDir);
      await writeJsonFile(this.deps.files, input.metadataPath, metadata);
    } catch {
      // Failure metadata is best effort and must never replace the original error.
    }
  }

  private buildMetadata(
    options: WikiOptions,
    repoRoot: string,
    commitId: string | null,
    graph: BuiltGraph,
    filesGenerated: string[],
    usage: Record<string, unknown>,
    llm: WikiLlm | undefined,
  ): WikiGenerationMetadata {
    return {
      generation_info: {
        timestamp: this.deps.clock.now().toISOString(),
        provider: llm?.provider ?? "offline",
        main_model: llm?.model ?? "deterministic",
        generator_version: this.version,
        repo_path: repoRoot,
        commit_id: commitId,
        language: options.language ?? null,
        layout: options.layout,
      },
      statistics: {
        total_components: Object.keys(graph.components).length,
        leaf_nodes: graph.leaf_nodes.length,
        max_depth: options.max_depth,
      },
      files_generated: filesGenerated,
      usage,
    };
  }

  private updateSummary(record: UpdateRecordData, usage: Record<string, unknown>): UpdateSummary {
    const calls = record.calls;
    const active = record.active.length;
    const adopted = record.ownership.length;
    const adoptedByAgent = record.ownership.filter((item) => typeof item.rule === "string" && item.rule.startsWith("4:")).length;
    const usageReport = record.usage_report && typeof record.usage_report === "object" ? record.usage_report as Record<string, unknown> : null;
    const usageTotals: Record<string, unknown> = usageReport && isRecord(usageReport.totals)
      ? usageReport.totals
      : { totals: usage.totals ?? {} };
    const diffCounts: Record<string, number> = {};
    if (isRecord(record.diff.counts)) {
      for (const [key, value] of Object.entries(record.diff.counts)) {
        if (typeof value === "number" && Number.isFinite(value)) diffCounts[key] = value;
      }
    }
    const nCalls = usageReport && typeof usageReport.n_calls === "number" ? usageReport.n_calls : calls.length;
    const outcome: UpdateSummary["outcome"] = record.outcome === "incremental" || record.outcome === "no_change"
      || record.outcome === "full_fallback" || record.outcome === "detector_failure"
      ? record.outcome
      : "detector_failure";
    return {
      run_id: record.run_id,
      started_at: record.started_at,
      outcome,
      finished_at: record.finished_at,
      rung: String(record.options.rung ?? "3"),
      revision: record.revision,
      diff_counts: diffCounts,
      n_active: active,
      n_adopted: adopted,
      n_adopted_by_agent: adoptedByAgent,
      fallback: record.fallback,
      n_calls: nCalls,
      usage_total: usageTotals,
      usage_report: usageReport ?? usage,
      pages_written: [...new Set(record.pages_written)].sort(),
      pages_removed: [...new Set(record.pages_removed)].sort(),
      wall_seconds: record.wall_seconds,
    };
  }

  private async moveDocsAside(docsDir: string, commitId: string | null): Promise<string> {
    const suffix = (commitId ?? "unknown").slice(0, 8);
    let target = `${docsDir}.prev-${suffix}`;
    let counter = 2;
    while (await this.deps.files.exists(target)) target = `${docsDir}.prev-${suffix}-${counter++}`;
    await this.deps.files.rename(docsDir, target);
    await ensureDir(this.deps.files, docsDir);
    return target;
  }

  async exportTechDocs(docsDir: string, outDir: string, options: { siteName?: string; repoUrl?: string; sourceUrlTemplate?: string; tree?: ModuleTree; components?: Readonly<Record<string, WikiNode>> } = {}): Promise<import("../domain/types.js").TechDocsResult> {
    const metadata = await readJsonFile<Record<string, unknown>>(this.deps.files, joinPath(docsDir, METADATA_FILENAME));
    const info = metadata && typeof metadata.generation_info === "object" && metadata.generation_info !== null
      ? metadata.generation_info as Record<string, unknown> : {};
    const remoteRepo = typeof info.repo_path === "string" ? info.repo_path : docsDir;
    return generateTechDocs(this.deps.files, {
      docsDir,
      outDir,
      ...options,
      detectRepoUrl: () => this.detectOriginUrl(remoteRepo),
    });
  }

  async exportHtml(docsDir: string, outputPath?: string, title?: string): Promise<string> {
    return generateHtmlViewer(this.deps.files, {
      docsDir,
      ...(outputPath === undefined ? {} : { outputPath }),
      ...(title === undefined ? {} : { title }),
    });
  }

  async analyzeRepoForSession(args: { repo_path: string; output_dir?: string; include_patterns?: string[]; exclude_patterns?: string[]; use_gitignore?: boolean }): Promise<{
    repoRoot: string;
    outputDir: string;
    graph: BuiltGraph;
    metadata: Record<string, unknown> | null;
    tree: ModuleTree;
    changes: import("../domain/types.js").WikiSessionChange | null;
  }> {
    const repoInput = args.repo_path;
    if (typeof repoInput !== "string" || repoInput.trim() === "") throw new InputError("wiki-repo", "repo_path must be a non-empty string");
    const repoRoot = await this.resolveRoot(repoInput);
    if (!(await this.deps.files.exists(repoRoot))) throw new InputError("wiki-repo", `Repository not found: ${repoRoot}`);
    const outputDir = args.output_dir === undefined
      ? joinPath(repoRoot, "docs")
      : isAbsolutePath(args.output_dir) ? resolvePath(args.output_dir) : resolvePath(repoRoot, args.output_dir);
    const config = await this.settings(repoRoot);
    const options = this.resolveOptions({
      cwd: repoRoot,
      output: outputDir,
      ...(args.include_patterns === undefined ? {} : { include: args.include_patterns }),
      ...(args.exclude_patterns === undefined ? {} : { exclude: args.exclude_patterns }),
      ...(args.use_gitignore === undefined ? {} : { use_gitignore: args.use_gitignore }),
    }, config, repoRoot);
    const graph = await buildWikiGraph(this.deps.files, repoRoot, options);
    const metadata = await readJsonFile<Record<string, unknown>>(this.deps.files, joinPath(outputDir, METADATA_FILENAME));
    const tree = await loadModuleTree(this.deps.files, outputDir);
    const changes = await this.detectChanges(repoRoot, outputDir, graph, metadata, tree);
    return { repoRoot, outputDir, graph, metadata, tree, changes };
  }

  async writeGenerationMetadataForSession(session: {
    repoRoot: string;
    outputDir: string;
    tree: ModuleTree;
    components: Record<string, WikiNode>;
    commitId: string | null;
  }): Promise<void> {
    const layout = await docsLayout(this.deps.files, session.outputDir);
    await organizeDocs(this.deps.files, session.outputDir, layout, session.tree);
    const pages = Object.values(await listDocFiles(this.deps.files, session.outputDir, session.tree));
    const metadata: WikiGenerationMetadata = {
      generation_info: {
        timestamp: this.deps.clock.now().toISOString(),
        provider: "ide",
        main_model: "ide-agent",
        generator_version: this.version,
        repo_path: session.repoRoot,
        commit_id: session.commitId,
        language: null,
        layout,
      },
      statistics: {
        total_components: Object.keys(session.components).length,
        leaf_nodes: Object.keys(session.components).length,
        max_depth: 2,
      },
      files_generated: [...new Set([...pages, MODULE_TREE_FILENAME, FIRST_MODULE_TREE_FILENAME, METADATA_FILENAME])].sort(),
      usage: {},
    };
    await this.writeMetadata(session.outputDir, metadata);
  }

  async currentCommit(repoPath: string): Promise<string | null> {
    try {
      return await this.deps.git.currentRevision(repoPath);
    } catch {
      return null;
    }
  }

  async graphDiff(oldGraphPath: string, newGraph: Record<string, WikiNode>): Promise<GraphDiff> {
    const old = await loadGraph(this.deps.files, oldGraphPath);
    return diffGraphs(old, newGraph);
  }
}

void commonPath; void copyTree; void moduleDocRelpath; void rewritePageLinks; void moduleAt; void loadGraph; void diffChangedIds; void diffCounts; void docRelpaths;
