import { InputError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import { isAbsolutePath, joinPath, relativePosixPath, resolvePath } from "../../../kernel/paths.js";
import type { ModuleTree, TechDocsResult, WikiNode } from "../domain/types.js";
import { rewritePageLinks, OVERVIEW_STEM } from "../domain/layout.js";
import { iterTreePaths } from "../domain/graph.js";
import { docPathMap, extractPageTitles, listDocFiles, loadModuleTree, readJsonFile } from "./docs.js";
import { pageTitleFromMarkdown } from "../domain/layout.js";
import { languageTag } from "../domain/language.js";

export const MARKER_FILENAME = ".codewiki-techdocs";
export const INDEX_FILENAME = "index.md";
const ASSET_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"]);

function isWithin(parent: string, child: string): boolean {
  const p = resolvePath(parent);
  const c = resolvePath(child);
  if (p === c) return true;
  const rel = relativePosixPath(p, c);
  return rel !== ".." && !rel.startsWith("../") && !isAbsolutePath(rel);
}

export function normalizeRepoUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let url = raw.trim();
  let scp = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/.exec(url);
  if (scp) url = `https://${scp[1]}/${scp[2]}`;
  const ssh = /^ssh:\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+)$/.exec(url);
  if (ssh) url = `https://${ssh[1]}/${ssh[2]}`;
  if (!url.startsWith("https://")) return undefined;
  url = url.replace(/^https:\/\/[^@/]+@/, "https://");
  return url.replace(/\.git$/, "").replace(/\/+$/, "");
}

const SOURCE_URL_TEMPLATES: Array<[string, string]> = [
  ["github", "{repo}/blob/{ref}/{path}"],
  ["gitlab", "{repo}/-/blob/{ref}/{path}"],
  ["bitbucket.org", "{repo}/src/{ref}/{path}"],
];
const COMMIT_URL_TEMPLATES: Array<[string, string]> = [
  ["github", "{repo}/commit/{ref}"],
  ["gitlab", "{repo}/-/commit/{ref}"],
  ["bitbucket.org", "{repo}/commits/{ref}"],
];

function hostKey(repoUrl: string | undefined, templates: Array<[string, string]>): string | undefined {
  if (!repoUrl) return undefined;
  return templates.find(([host]) => repoUrl.includes(host))?.[0];
}

function sourceUrlTemplate(repoUrl: string | undefined): string | undefined {
  const host = hostKey(repoUrl, SOURCE_URL_TEMPLATES);
  return host ? SOURCE_URL_TEMPLATES.find(([candidate]) => candidate === host)?.[1] : undefined;
}

function humanize(name: string): string {
  return name.replaceAll("_", " ");
}

function navTitles(titles: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [stem, title] of Object.entries(titles)) result[stem] = title.replaceAll("`", "");
  return result;
}

function titledLinkText(text: string, titles: Record<string, string>): string {
  const linkRe = /\[([^\]\n]+)\]\(\s*<?([^)\s<>#]+\.md)/g;
  let inFence = false;
  return text.split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return line; }
    if (inFence) return line;
    return line.replace(linkRe, (full, label: string, target: string) => {
      const base = target.includes("/") ? target.slice(target.lastIndexOf("/") + 1) : target;
      const stem = base.slice(0, -3);
      const cleanLabel = label.trim().replace(/^`|`$/g, "");
      if ((cleanLabel === stem || cleanLabel === `${stem}.md`) && titles[stem]) {
        return full.replace(`[${label}]`, `[${titles[stem]}]`);
      }
      return full;
    });
  }).join("\n");
}

const NON_PROSE_RE = /^(#|\||>|[-*+]\s|\d+[.)]\s|!\[|<|---|\*\*\*|___)/;

function descriptionOf(text: string): string | undefined {
  let seenH1 = false;
  let inFence = false;
  const paragraph: string[] = [];
  for (const line of text.split("\n")) {
    const stripped = line.trim();
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      if (paragraph.length > 0) break;
      continue;
    }
    if (inFence) continue;
    if (!seenH1) {
      seenH1 = stripped.startsWith("# ");
      continue;
    }
    if (stripped === "") {
      if (paragraph.length > 0) break;
      continue;
    }
    if (NON_PROSE_RE.test(stripped)) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(stripped);
  }
  if (paragraph.length === 0) return undefined;
  let plain = paragraph.join(" ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  plain = plain.replace(/[*_`]/g, "");
  if (plain.length > 160) plain = `${plain.slice(0, 159).split(" ").slice(0, -1).join(" ")}…`;
  return plain;
}

function yamlScalar(value: string): string {
  if (value === "") return "''";
  const risky = /^[\s\-?:,\[\]{}#&*!|>'"%@`]/.test(value)
    || value.includes(": ") || value.includes(" #") || value.includes("\n") || value.includes("\r")
    || /^(?:true|false|null|yes|no|on|off|~)$/i.test(value)
    || /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value);
  if (!risky) return value;
  return `'${value.replaceAll("'", "''")}'`;
}

function yamlKey(key: string): string {
  return yamlScalar(key);
}

function yamlLines(value: unknown, indent = 0): string[] {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}[]`];
    const lines: string[] = [];
    for (const item of value) {
      if (typeof item === "object" && item !== null) {
        const nested = yamlLines(item, indent + 2);
        const first = nested[0]!;
        lines.push(`${pad}- ${first.trimStart()}`);
        lines.push(...nested.slice(1));
      } else lines.push(`${pad}- ${yamlScalar(String(item))}`);
    }
    return lines;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return [`${pad}{}`];
    const lines: string[] = [];
    for (const [key, val] of entries) {
      if (typeof val === "object" && val !== null) {
        if (Array.isArray(val) && val.length === 0) lines.push(`${pad}${yamlKey(key)}: []`);
        else if (!Array.isArray(val) && Object.keys(val as object).length === 0) lines.push(`${pad}${yamlKey(key)}: {}`);
        else {
          lines.push(`${pad}${yamlKey(key)}:`);
          lines.push(...yamlLines(val, indent + 2));
        }
      } else lines.push(`${pad}${yamlKey(key)}: ${yamlScalar(String(val))}`);
    }
    return lines;
  }
  return [`${pad}${yamlScalar(String(value))}`];
}

function moduleComponents(tree: ModuleTree): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const entry of iterTreePaths(tree)) {
    const name = entry.path[entry.path.length - 1]!;
    result[name] = (entry.info.components ?? []).filter((id): id is string => typeof id === "string");
  }
  return result;
}

function quotePathComponent(path: string): string {
  return path.split("/").map((part) => encodeURIComponent(part)).join("/");
}

function buildNav(level: ModuleTree, pages: Record<string, string>, titles: Record<string, string>): unknown[] {
  const nav: unknown[] = [];
  for (const [name, info] of Object.entries(level)) {
    const title = titles[name] || humanize(name);
    const rel = pages[name];
    const children = info?.children && typeof info.children === "object" ? info.children : {};
    const childNav = buildNav(children, pages, titles);
    if (childNav.length > 0) nav.push({ [title]: ([...(rel ? [{ [title]: rel }] : [])] as unknown[]).concat(...childNav) });
    else if (rel) nav.push({ [title]: rel });
  }
  return nav;
}

function navPages(nav: unknown): Set<string> {
  if (typeof nav === "string") return new Set([nav]);
  if (Array.isArray(nav)) {
    const out = new Set<string>();
    for (const item of nav) for (const page of navPages(item)) out.add(page);
    return out;
  }
  if (typeof nav === "object" && nav !== null) {
    const out = new Set<string>();
    for (const value of Object.values(nav as Record<string, unknown>)) for (const page of navPages(value)) out.add(page);
    return out;
  }
  return new Set();
}

function banner(info: Record<string, unknown>, repoUrl: string | undefined): string {
  const commit = typeof info.commit_id === "string" ? info.commit_id : undefined;
  const date = typeof info.timestamp === "string" ? info.timestamp.slice(0, 10) : "";
  const model = typeof info.main_model === "string" ? info.main_model : undefined;
  const parts = ["This page was written by CodeWiki from the source code"];
  if (commit) {
    let short = `\`${commit.slice(0, 8)}\``;
    const host = hostKey(repoUrl, COMMIT_URL_TEMPLATES);
    if (host && repoUrl) short = `[${short}](${COMMIT_URL_TEMPLATES.find(([h]) => h === host)![1].replaceAll("{repo}", repoUrl).replaceAll("{ref}", commit)})`;
    parts.push(`at commit ${short}`);
  }
  if (date) parts.push(`on ${date}`);
  if (model) parts.push(`with \`${model}\``);
  return `!!! info "Generated documentation"\n    ${parts.join(" ")}. Check the code before relying on details.\n`;
}

function componentsBlock(components: readonly string[], template: string | undefined, repoUrl: string | undefined, commit: string | undefined): string {
  if (components.length === 0) return "";
  const lines = [`??? abstract "Documented components (${components.length})"`];
  for (const componentId of components.slice(0, 50)) {
    const sep = componentId.indexOf("::");
    const path = sep >= 0 ? componentId.slice(0, sep) : componentId;
    const symbol = sep >= 0 ? componentId.slice(sep + 2) : (path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path);
    const label = `\`${symbol}\``;
    if (template && repoUrl && commit) {
      const url = template.replaceAll("{repo}", repoUrl).replaceAll("{ref}", commit).replaceAll("{path}", quotePathComponent(path));
      lines.push(`    - [${label}](${url}) — \`${path}\``);
    } else lines.push(`    - ${label} — \`${path}\``);
  }
  if (components.length > 50) lines.push(`    - … and ${components.length - 50} more`);
  return `\n\n${lines.join("\n")}\n`;
}

function insertAfterH1(text: string, block: string): string {
  const lines = text.split("\n");
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (!inFence && line.startsWith("# ")) {
      return [...lines.slice(0, i + 1), "", block.trimEnd(), ...lines.slice(i + 1)].join("\n");
    }
  }
  return `${block.trimEnd()}\n\n${text}`;
}

function frontMatter(title: string, description: string | undefined): string {
  const lines = ["---", `title: ${yamlScalar(title)}`];
  if (description) lines.push(`description: ${yamlScalar(description)}`);
  lines.push("---", "", "");
  return lines.join("\n");
}

export async function generateTechDocs(
  files: FileStore,
  options: {
    docsDir: string;
    outDir: string;
    siteName?: string;
    repoUrl?: string;
    sourceUrlTemplate?: string;
    tree?: ModuleTree;
    components?: Readonly<Record<string, WikiNode>>;
    detectRepoUrl?: () => Promise<string | undefined>;
  },
): Promise<TechDocsResult> {
  const docsDir = resolvePath(options.docsDir);
  const outDir = resolvePath(options.outDir);
  if (isWithin(docsDir, outDir) || isWithin(outDir, docsDir)) {
    throw new InputError("techdocs-output", `TechDocs output ${outDir} must be outside the CodeWiki docs ${docsDir} (and must not contain them)`);
  }
  const tree = options.tree ?? await loadModuleTree(files, docsDir);
  const pages = await listDocFiles(files, docsDir, tree);
  if (Object.keys(pages).length === 0) throw new InputError("techdocs-empty", `No CodeWiki pages found in ${docsDir}`);
  const outDocs = joinPath(outDir, "docs");
  if (await files.exists(outDocs)) {
    if (!(await files.isFile(joinPath(outDocs, MARKER_FILENAME)))) {
      throw new InputError("techdocs-existing", `${outDocs} exists and was not generated by CodeWiki; refusing to replace it`);
    }
  }
  const metadata = await readJsonFile<Record<string, unknown>>(files, joinPath(docsDir, "metadata.json"));
  const info = (metadata?.generation_info && typeof metadata.generation_info === "object" ? metadata.generation_info : {}) as Record<string, unknown>;
  const commit = typeof info.commit_id === "string" && info.commit_id !== "" ? info.commit_id : undefined;
  let repoUrl = normalizeRepoUrl(options.repoUrl);
  if (!repoUrl && options.detectRepoUrl) {
    const detected = await options.detectRepoUrl().catch(() => undefined);
    repoUrl = normalizeRepoUrl(detected);
  }
  const sourceTemplate = options.sourceUrlTemplate ?? sourceUrlTemplate(repoUrl);
  const siteName = options.siteName ?? ((typeof info.repo_path === "string" ? info.repo_path.replace(/\/+$/, "").split("/").pop() : "") || "Code Wiki");
  const outPages: Record<string, string> = {};
  for (const [stem, rel] of Object.entries(pages)) outPages[stem] = stem === OVERVIEW_STEM ? INDEX_FILENAME : rel;
  const titles = await extractPageTitles(files, docsDir, tree);
  for (const [stem, rel] of Object.entries(pages)) {
    if (!(stem in titles)) {
      const title = pageTitleFromMarkdown(await files.readText(joinPath(docsDir, ...rel.split("/"))).catch(() => ""));
      if (title) titles[stem] = title;
    }
  }
  const components = moduleComponents(tree);
  const bannerText = banner(info, repoUrl);
  if (await files.exists(outDocs)) await files.remove(outDocs, { recursive: true, force: true });
  await files.mkdir(outDocs, true);
  await files.writeText(joinPath(outDocs, MARKER_FILENAME), "Generated by codewiki; replaced on every run.\n");
  let overviewDescription: string | undefined;
  for (const [stem, rel] of Object.entries(pages)) {
    const outRel = outPages[stem]!;
    const original = await files.readText(joinPath(docsDir, ...rel.split("/")));
    let text = titledLinkText(original, titles);
    text = rewritePageLinks(text, outRel, outPages);
    const description = descriptionOf(text);
    if (stem === OVERVIEW_STEM) overviewDescription = description;
    text = insertAfterH1(text, bannerText);
    text = text.replace(/\n+$/, "") + componentsBlock(components[stem] ?? [], sourceTemplate, repoUrl, commit);
    const title = titles[stem] || humanize(stem);
    const target = joinPath(outDocs, ...outRel.split("/"));
    await files.mkdir(target.slice(0, target.lastIndexOf("/")) || outDocs, true);
    await files.writeTextAtomic(target, `${frontMatter(title, description)}${text}\n`);
  }
  const copyAssets = async (relativeDir: string): Promise<void> => {
    const absoluteDir = relativeDir === "" ? docsDir : joinPath(docsDir, ...relativeDir.split("/"));
    const entries = await files.readdir(absoluteDir).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || entry.name === "temp") continue;
        await copyAssets(relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf(".");
        const ext = dot >= 0 ? entry.name.slice(dot).toLowerCase() : "";
        if (!ASSET_EXTENSIONS.has(ext)) continue;
        const relative = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
        const target = joinPath(outDocs, ...relative.split("/"));
        await files.mkdir(target.slice(0, target.lastIndexOf("/")) || outDocs, true);
        const source = joinPath(docsDir, ...relative.split("/"));
        if (files.readBytes && files.writeBytes) await files.writeBytes(target, await files.readBytes(source));
        else await files.writeText(target, await files.readText(source));
      }
    }
  };
  await copyAssets("");
  const navTitleMap = navTitles(titles);
  const nav: unknown[] = [];
  if (OVERVIEW_STEM in outPages) nav.push({ [navTitleMap.overview ?? "Overview"]: INDEX_FILENAME });
  nav.push(...buildNav(tree, outPages, navTitleMap));
  const inNav = navPages(nav);
  for (const [stem, rel] of Object.entries(outPages).sort()) {
    if (!inNav.has(rel)) nav.push({ [navTitleMap[stem] ?? humanize(stem)]: rel });
  }
  const config: Record<string, unknown> = { site_name: siteName };
  if (overviewDescription) config.site_description = overviewDescription;
  if (repoUrl) config.repo_url = repoUrl;
  config.edit_uri = "";
  config.docs_dir = "docs";
  config.nav = nav;
  config.plugins = ["techdocs-core"];
  const mkdocs = [
    ...yamlLines(config),
    "markdown_extensions:",
    "  - pymdownx.superfences:",
    "      custom_fences:",
    "        - name: mermaid",
    "          class: mermaid",
    "          format: !!python/name:pymdownx.superfences.fence_code_format",
    "",
  ].join("\n");
  await files.writeTextAtomic(joinPath(outDir, "mkdocs.yml"), mkdocs);
  return { out_dir: outDir, pages: Object.keys(pages).length, commit: commit ?? null };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function infoHtml(metadata: Record<string, unknown> | null): string {
  const info = metadata && typeof metadata.generation_info === "object" && metadata.generation_info !== null
    ? metadata.generation_info as Record<string, unknown> : null;
  if (!info) return "";
  const stats = metadata && typeof metadata.statistics === "object" && metadata.statistics !== null
    ? metadata.statistics as Record<string, unknown> : {};
  const rows: string[] = [];
  if (info.main_model) rows.push(`<div class="info-row"><strong>Model:</strong> ${escapeHtml(String(info.main_model))}</div>`);
  if (typeof info.timestamp === "string") rows.push(`<div class="info-row"><strong>Generated:</strong> ${escapeHtml(info.timestamp.slice(0, 10))}</div>`);
  if (info.commit_id) rows.push(`<div class="info-row"><strong>Commit:</strong> ${escapeHtml(String(info.commit_id).slice(0, 8))}</div>`);
  if (stats.total_components) rows.push(`<div class="info-row"><strong>Components:</strong> ${escapeHtml(String(stats.total_components))}</div>`);
  if (stats.max_depth) rows.push(`<div class="info-row"><strong>Max Depth:</strong> ${escapeHtml(String(stats.max_depth))}</div>`);
  return rows.join("\n");
}

export async function generateHtmlViewer(
  files: FileStore,
  options: { docsDir: string; outputPath?: string; title?: string; tree?: ModuleTree; repositoryUrl?: string; config?: Record<string, unknown> },
): Promise<string> {
  const docsDir = resolvePath(options.docsDir);
  const tree = options.tree ?? await loadModuleTree(files, docsDir);
  const pages = await docPathMap(files, docsDir, tree);
  const metadata = await readJsonFile<Record<string, unknown>>(files, joinPath(docsDir, "metadata.json"));
  const info = metadata && typeof metadata.generation_info === "object" && metadata.generation_info !== null
    ? metadata.generation_info as Record<string, unknown> : {};
  const language = typeof info.language === "string" ? info.language : null;
  const titles = language ? await extractPageTitles(files, docsDir, tree) : {};
  const output = resolvePath(options.outputPath ?? joinPath(docsDir, "index.html"));
  const outputDir = output.slice(0, output.lastIndexOf("/")) || docsDir;
  const docsBase = docsDir === outputDir ? "." : relativePosixPath(outputDir, docsDir);
  const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c").replace(/-->/g, "--\\>");
  const repoLink = options.repositoryUrl
    ? `<a href="${escapeHtml(options.repositoryUrl)}" class="repo-link" target="_blank" rel="noopener">View Repository</a>`
    : "";
  const infoContent = infoHtml(metadata);
  const html = `<!doctype html>
<html lang="${escapeHtml(languageTag(language))}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.title ?? "Code Wiki")}</title>
<style>
:root{--bg:#fff;--panel:#f8fafc;--text:#334155;--heading:#0f172a;--border:#e2e8f0;--accent:#d95f00;--code:#f1f5f9}
html[data-theme="dark"]{--bg:#0f172a;--panel:#111827;--text:#cbd5e1;--heading:#f1f5f9;--border:#334155;--accent:#ff9a2e;--code:#1e293b}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,sans-serif;color:var(--text);background:var(--bg);display:flex;min-height:100vh}
.sidebar{width:300px;position:fixed;height:100vh;overflow:auto;padding:20px;background:var(--panel);border-right:1px solid var(--border)}
.content{flex:1;margin-left:300px;padding:32px 48px;max-width:1060px;line-height:1.6}.sidebar h1{font-size:18px;color:var(--heading);margin:0 0 12px}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}.repo-link{display:inline-block;border:1px solid var(--border);border-radius:6px;padding:6px 10px;margin-bottom:12px}
.repo-info{margin-bottom:16px;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:12px}.info-row{margin:2px 0}
input{width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--bg);color:var(--text);margin-bottom:12px}
.nav-group{margin-left:10px}.nav-item{display:block;padding:5px 6px;border-radius:5px;color:var(--text)}.nav-item.active{background:var(--accent);color:#fff}
pre{background:var(--code);padding:14px;border-radius:8px;overflow:auto}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em}
table{border-collapse:collapse}th,td{border:1px solid var(--border);padding:6px 10px}blockquote{border-left:3px solid var(--border);margin-left:0;padding-left:12px}
.markdown-content h1,.markdown-content h2,.markdown-content h3{color:var(--heading)}.markdown-content img{max-width:100%}
@media(max-width:800px){.sidebar{position:static;width:100%;height:auto}.content{margin-left:0;padding:20px}body{display:block}}
</style>
</head>
<body>
<aside class="sidebar">
<div class="sidebar-top"><div class="logo">Code Wiki</div><button id="theme-toggle" type="button" aria-label="Toggle theme">◐</button></div>
${repoLink}
${infoContent ? `<section class="repo-info"><h4>Documentation</h4>${infoContent}</section>` : ""}
<input id="nav-filter" type="search" placeholder="Filter pages..." aria-label="Filter pages">
<nav id="navigation"></nav>
</aside>
<main class="content"><article id="content" class="markdown-content"></article></main>
<script>
const PAGE_TITLES = ${safeJson(titles)};
const DOC_PATHS = ${safeJson(pages)};
const MODULE_TREE = ${safeJson(tree)};
const METADATA = ${safeJson(metadata)};
const CONFIG = ${safeJson(options.config ?? {})};
const DOCS_BASE_PATH = ${safeJson(docsBase)};
(function(){
  "use strict";
  var cache = {};
  function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
  function slug(s){return String(s).toLowerCase().replace(/[^a-z0-9\\s_-]/g,"").trim().replace(/\\s+/g,"-");}
  function inline(s){
    s = s.replace(/!\\[([^\\]]*)\\]\\(([^)]+)\\)/g, function(_,alt,src){return '<img alt="'+esc(alt)+'" src="'+esc(src)+'">';});
    s = s.replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, function(_,label,href){return '<a href="'+esc(href)+'">'+esc(label)+'</a>';});
    s = s.replace(/\`([^\`]+)\`/g, function(_,code){return '<code>'+esc(code)+'</code>';});
    s = s.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>').replace(/\\*([^*]+)\\*/g, '<em>$1</em>');
    return s;
  }
  function renderMarkdown(md){
    var lines = String(md).replace(/\\r\\n/g,"\\n").split("\\n");
    var out = [], i = 0, inCode = false, codeLang = "", code = [];
    while (i < lines.length) {
      var line = lines[i];
      if (/^\\s*(\`\`\`|~~~)/.test(line)) {
        if (inCode) {
          if (codeLang === "mermaid") out.push('<pre class="mermaid">' + esc(code.join("\\n")) + '</pre>');
          else out.push('<pre><code class="language-' + esc(codeLang) + '">' + esc(code.join("\\n")) + '</code></pre>');
          inCode = false; code = []; codeLang = "";
        } else { inCode = true; codeLang = line.trim().replace(/^(\`\`\`|~~~)/,"").trim(); }
        i++; continue;
      }
      if (inCode) { code.push(line); i++; continue; }
      var heading = /^(#{1,6})\\s+(.*)$/.exec(line);
      if (heading) { var level = heading[1].length; var text = heading[2].replace(/\\s+#+$/,""); out.push('<h'+level+' id="'+esc(slug(text))+'">'+inline(esc(text))+'</h'+level+'>'); i++; continue; }
      if (/^\\s*[-*+]\\s+/.test(line)) {
        var items = [];
        while (i < lines.length && /^\\s*[-*+]\\s+/.test(lines[i])) { items.push('<li>'+inline(esc(lines[i].replace(/^\\s*[-*+]\\s+/,"")))+'</li>'); i++; }
        out.push('<ul>'+items.join("")+'</ul>'); continue;
      }
      if (/^\\s*\\d+[.)]\\s+/.test(line)) {
        var oitems = [];
        while (i < lines.length && /^\\s*\\d+[.)]\\s+/.test(lines[i])) { oitems.push('<li>'+inline(esc(lines[i].replace(/^\\s*\\d+[.)]\\s+/,"")))+'</li>'); i++; }
        out.push('<ol>'+oitems.join("")+'</ol>'); continue;
      }
      if (/^\\|/.test(line) && i + 1 < lines.length && /^\\|?\\s*:?-+/.test(lines[i+1])) {
        var rows = [];
        while (i < lines.length && /^\\|/.test(lines[i])) { rows.push(lines[i].replace(/^\\||\\|$/g,"").split("|").map(function(c){return c.trim();})); i++; }
        var head = rows.shift();
        out.push('<table><thead><tr>'+head.map(function(c){return '<th>'+inline(esc(c))+'</th>';}).join("")+'</tr></thead><tbody>'+rows.map(function(r){return '<tr>'+r.map(function(c){return '<td>'+inline(esc(c))+'</td>';}).join("")+'</tr>';}).join("")+'</tbody></table>');
        continue;
      }
      if (/^\\s*>/.test(line)) { out.push('<blockquote>'+inline(esc(line.replace(/^\\s*>\\s?/,"")))+'</blockquote>'); i++; continue; }
      if (/^\\s*---\\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      if (line.trim() === "") { i++; continue; }
      var para = [];
      while (i < lines.length && lines[i].trim() !== "" && !/^(#{1,6})\\s|^\\s*[-*+]\\s|^\\s*\\d+[.)]\\s|^\\s*(\`\`\`|~~~)|^\\s*>|^\\|/.test(lines[i])) { para.push(lines[i]); i++; }
      if (para.length) out.push('<p>'+inline(esc(para.join(" ")))+'</p>');
    }
    if (inCode) out.push('<pre><code>'+esc(code.join("\\n"))+'</code></pre>');
    return out.join("\\n");
  }
  function docFileFor(key){
    if (Object.prototype.hasOwnProperty.call(DOC_PATHS,key)) return DOC_PATHS[key];
    if (key === "overview") return "overview.md";
    return key + ".md";
  }
  function titleFor(key){ return Object.prototype.hasOwnProperty.call(PAGE_TITLES,key) ? PAGE_TITLES[key] : key.replace(/_/g," "); }
  function buildNavigation(){
    var nav = document.getElementById("navigation"), html = "";
    function item(key,node,depth){
      var file = docFileFor(key);
      var children = node && node.children ? Object.keys(node.children) : [];
      html += '<a class="nav-item" data-file="'+esc(file)+'" href="#/'+encodeURIComponent(file)+'">'+esc(titleFor(key))+'</a>';
      if (children.length) { html += '<div class="nav-group">'; children.forEach(function(c){ item(c,node.children[c],depth+1); }); html += '</div>'; }
    }
    Object.keys(MODULE_TREE||{}).forEach(function(k){ item(k, MODULE_TREE[k], 0); });
    html += '<a class="nav-item" data-file="overview.md" href="#/'+encodeURIComponent("overview.md")+'">'+esc(PAGE_TITLES.overview || "Overview")+'</a>';
    nav.innerHTML = html;
  }
  function parseHash(){
    var h = location.hash;
    if (h.indexOf("#/") === 0) {
      var raw = h.slice(2), sep = raw.indexOf(":");
      var filePart = sep === -1 ? raw : raw.slice(0, sep);
      try { return { file: decodeURIComponent(filePart), anchor: sep === -1 ? null : decodeURIComponent(raw.slice(sep+1)) }; } catch(e){}
    }
    return { file: null, anchor: null };
  }
  function resolveFile(file){
    if (Object.values(DOC_PATHS).indexOf(file) !== -1) return file;
    var stem = file.replace(/\\.md$/, "");
    if (Object.prototype.hasOwnProperty.call(DOC_PATHS, stem)) return DOC_PATHS[stem];
    return file;
  }
  async function load(file, anchor){
    var target = resolveFile(file || "overview.md");
    var el = document.getElementById("content");
    var md = cache[target];
    if (md === undefined) {
      var url = DOCS_BASE_PATH === "." ? target : DOCS_BASE_PATH.replace(/\\/$/,"") + "/" + target;
      var res = await fetch(url);
      if (!res.ok) { el.innerHTML = '<h1>Not found</h1><p>'+esc(target)+'</p>'; return; }
      md = await res.text(); cache[target] = md;
    }
    el.innerHTML = renderMarkdown(md);
    var stem = target.split("/").pop().replace(/\\.md$/,"");
    document.title = (PAGE_TITLES[stem] || stem) + " · " + document.title.split(" · ")[0];
    document.querySelectorAll(".nav-item").forEach(function(n){ n.classList.toggle("active", n.getAttribute("data-file") === target); });
    if (typeof window.mermaid !== "undefined") { try { window.mermaid.run({ querySelector: "#content .mermaid" }); } catch(e){} }
    if (anchor) { var a = document.getElementById(anchor); if (a) a.scrollIntoView(); } else window.scrollTo(0,0);
  }
  document.getElementById("nav-filter").addEventListener("input", function(){
    var q = this.value.trim().toLowerCase();
    document.querySelectorAll("#navigation .nav-item").forEach(function(n){ n.style.display = n.textContent.toLowerCase().includes(q) ? "" : "none"; });
  });
  document.getElementById("theme-toggle").addEventListener("click", function(){
    var dark = document.documentElement.getAttribute("data-theme") === "dark";
    document.documentElement.setAttribute("data-theme", dark ? "light" : "dark");
    try { localStorage.setItem("codewiki-theme", dark ? "light" : "dark"); } catch(e){}
  });
  document.getElementById("navigation").addEventListener("click", function(e){
    var link = e.target.closest(".nav-item"); if (!link) return;
    e.preventDefault(); location.hash = "#/" + encodeURIComponent(link.getAttribute("data-file"));
  });
  window.addEventListener("hashchange", function(){ var r = parseHash(); load(r.file, r.anchor); });
  document.addEventListener("DOMContentLoaded", function(){ buildNavigation(); var r = parseHash(); load(r.file, r.anchor); });
})();
</script>
</body>
</html>
`;
  await files.writeTextAtomic(output, html);
  return output;
}
