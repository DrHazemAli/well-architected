import type { FileStore } from "../../../kernel/files.js";
import { dirnamePath, isAbsolutePath, joinPath, relativePosixPath, resolvePath } from "../../../kernel/paths.js";
import { validateMermaidContent, type MermaidReport } from "../domain/mermaid.js";

export class DocPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocPathError";
  }
}

export class DocEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocEditError";
  }
}

/** True when `candidate` is equal to or nested under `base` (lexical, resolved paths). */
export function isWithinPath(base: string, candidate: string): boolean {
  const from = resolvePath(base);
  const to = resolvePath(candidate);
  if (from === to) return true;
  const rel = relativePosixPath(from, to);
  return rel !== ".." && !rel.startsWith("../") && !isAbsolutePath(rel);
}

/**
 * Resolve a path to its real location even when trailing segments do not exist
 * yet. Existing symlinked ancestors are resolved so containment checks cannot
 * be bypassed by a symlink inside the docs tree.
 */
export async function canonicalizePath(files: FileStore, target: string): Promise<string> {
  const resolved = resolvePath(target);
  const missing: string[] = [];
  let current = resolved;
  for (;;) {
    try {
      const real = await files.realpath(current);
      return missing.length === 0 ? resolvePath(real) : resolvePath(joinPath(real, ...[...missing].reverse()));
    } catch {
      const parent = dirnamePath(current);
      if (parent === current) return resolved;
      const segment = current.slice(parent === "/" ? 1 : parent.length + 1);
      if (segment !== "") missing.push(segment);
      current = parent;
    }
  }
}

export interface ResolveDocTargetOptions {
  appendMd?: boolean;
  allowAbsolute?: boolean;
  absoluteError?: string;
  escapeMessage?: string;
}

export interface ResolvedDocTarget {
  /** Lexical absolute path used for filesystem operations. */
  abs: string;
  /** Path relative to the docs directory. */
  rel: string;
  /** Canonical path after resolving existing symlinked ancestors. */
  canonical: string;
}

/** Resolve and verify a documentation path against lexical and real-path escapes. */
export async function resolveDocTarget(
  files: FileStore,
  docsDir: string,
  filename: string,
  options: ResolveDocTargetOptions = {},
): Promise<ResolvedDocTarget> {
  if (filename === "") throw new DocPathError("filename is required");
  if (filename.includes("\0")) throw new DocPathError("path contains a null byte");
  if (!options.allowAbsolute && isAbsolutePath(filename)) {
    throw new DocPathError(options.absoluteError ?? `path must be relative to the documentation directory: ${filename}`);
  }
  const name = options.appendMd === true && !filename.endsWith(".md") ? `${filename}.md` : filename;
  const abs = isAbsolutePath(name) ? resolvePath(name) : resolvePath(docsDir, name);
  const canonicalBase = await canonicalizePath(files, docsDir);
  const canonicalTarget = await canonicalizePath(files, abs);
  if (!isWithinPath(canonicalBase, canonicalTarget)) {
    throw new DocPathError(options.escapeMessage ?? `Path ${filename} escapes output directory.`);
  }
  const rel = relativePosixPath(resolvePath(docsDir), abs);
  return { abs, rel, canonical: canonicalTarget };
}

export interface ApplyDocEditOptions {
  command: "str_replace" | "insert";
  oldStr?: string | undefined;
  newStr?: string | undefined;
  insertLine?: number | undefined;
  clampInsertLine?: boolean | undefined;
  label?: string | undefined;
}

export interface AppliedDocEdit {
  next: string;
  changed: boolean;
  /** Zero-based line index of the edit start in the resulting document. */
  position: number;
  /** Number of inserted/replacement lines. */
  lineCount: number;
}

/** Shared deterministic str_replace/insert semantics for MCP and updater agents. */
export function applyDocEdit(current: string, options: ApplyDocEditOptions): AppliedDocEdit {
  const label = options.label ?? "document";
  if (options.command === "str_replace") {
    if (options.oldStr === undefined) throw new DocEditError("old_str is required");
    if (options.oldStr === "") throw new DocEditError("old_str is required for str_replace.");
    const newStr = options.newStr ?? "";
    const occurrences = current.split(options.oldStr).length - 1;
    if (occurrences === 0) throw new DocEditError(`old_str not found in ${label}`);
    if (occurrences > 1) throw new DocEditError(`old_str appears ${occurrences} times in ${label}. Make it unique.`);
    const next = current.replace(options.oldStr, newStr);
    const position = current.split(options.oldStr)[0]!.split("\n").length - 1;
    return { next, changed: next !== current, position, lineCount: newStr.split("\n").length };
  }
  if (options.command === "insert") {
    const newStr = options.newStr ?? "";
    if (newStr === "") throw new DocEditError("new_str is required");
    const lines = current.split("\n");
    const requested = options.insertLine ?? 0;
    if (!Number.isFinite(requested)) throw new DocEditError("insert_line out of range");
    let insertLine = Math.floor(requested);
    if (options.clampInsertLine === true) insertLine = Math.min(lines.length, Math.max(0, insertLine));
    else if (insertLine < 0 || insertLine > lines.length) throw new DocEditError("insert_line out of range");
    const newLines = newStr.split("\n");
    lines.splice(insertLine, 0, ...newLines);
    return { next: lines.join("\n"), changed: true, position: insertLine, lineCount: newLines.length };
  }
  throw new DocEditError(`Unknown edit command: ${String((options as { command?: unknown }).command ?? "")}`);
}

export interface WrittenDoc {
  content: string;
  validation: MermaidReport;
}

/** Validate/repair Mermaid content and atomically persist a documentation page. */
export async function writeDocContent(files: FileStore, path: string, content: string): Promise<WrittenDoc> {
  const validation = validateMermaidContent(content, true);
  await files.mkdir(dirnamePath(path), true);
  await files.writeTextAtomic(path, validation.content);
  return { content: validation.content, validation };
}
