/**
 * Pure path helpers for Core logic. They avoid Node runtime modules so the
 * Core root remains reusable by non-Node hosts. Callers that resolve relative
 * paths must pass an absolute base (typically a Git root or host cwd).
 */
export type PathStyle = "posix" | "win32";

function detectStyle(path: string): PathStyle {
  if (/^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || (path.includes("\\") && !path.includes("/"))) {
    return "win32";
  }
  return "posix";
}

function separator(style: PathStyle): string {
  return style === "win32" ? "\\" : "/";
}

interface ParsedPath {
  root: string;
  segments: string[];
}

function parsePath(path: string, style: PathStyle): ParsedPath {
  let text = path;
  let root = "";
  if (style === "win32") {
    text = text.replaceAll("/", "\\");
    const drive = /^([A-Za-z]:)(?:\\|$)/.exec(text);
    if (drive !== null) {
      root = `${drive[1]}\\`;
      text = text.slice(drive[0].length);
    } else if (text.startsWith("\\\\")) {
      const parts = text.slice(2).split("\\").filter((segment) => segment !== "");
      if (parts.length >= 2) {
        root = `\\\\${parts[0]}\\${parts[1]}\\`;
        text = parts.slice(2).join("\\");
      } else if (parts.length === 1) {
        root = "\\";
        text = parts[0] ?? "";
      } else {
        root = "\\\\";
        text = "";
      }
    } else if (text.startsWith("\\")) {
      root = "\\";
      text = text.replace(/^\\+/, "");
    }
  } else if (text.startsWith("/")) {
    root = "/";
    text = text.replace(/^\/+/, "");
  }
  const segments = text.split(/[\\/]/).filter((segment) => segment !== "");
  return { root, segments };
}

function normalizeSegments(root: string, segments: readonly string[]): string[] {
  const normalized: string[] = [];
  for (const segment of segments) {
    if (segment === ".") continue;
    if (segment === "..") {
      const last = normalized[normalized.length - 1];
      if (last !== undefined && last !== "..") {
        normalized.pop();
      } else if (root === "") {
        normalized.push("..");
      }
      continue;
    }
    normalized.push(segment);
  }
  return normalized;
}

function formatPath(root: string, segments: readonly string[], style: PathStyle, trailingSeparator = false): string {
  const sep = separator(style);
  let result: string;
  if (style === "win32") {
    if (root !== "") result = root + segments.join(sep);
    else result = segments.length === 0 ? "." : segments.join(sep);
  } else if (root === "/") {
    result = `/${segments.join("/")}`;
  } else {
    result = segments.length === 0 ? "." : segments.join("/");
  }
  if (trailingSeparator && !result.endsWith(sep)) result += sep;
  return result;
}

export function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);
}

export function joinPath(...parts: readonly string[]): string {
  const nonEmpty = parts.filter((part) => part !== "");
  if (nonEmpty.length === 0) return ".";
  const style: PathStyle = nonEmpty.some((part) => detectStyle(part) === "win32") ? "win32" : "posix";
  const sep = separator(style);
  let root = "";
  const segments: string[] = [];
  let first = true;
  for (const part of nonEmpty) {
    const parsed = parsePath(part, style);
    if (first) {
      root = parsed.root;
      first = false;
    } else if (style === "win32" && parsed.root !== "" && root !== "" && parsed.root !== root) {
      // Node's path.join keeps the first root and keeps a later drive as a segment.
      const drive = /^([A-Za-z]:)/.exec(part);
      if (drive !== null && /^[A-Za-z]:[\\/]/.test(part)) {
        segments.push(drive[1]!);
      }
    }
    segments.push(...parsed.segments);
  }
  const last = nonEmpty[nonEmpty.length - 1]!;
  const trailing = last.endsWith(sep) || (style === "win32" && last.endsWith("/"));
  return formatPath(root, normalizeSegments(root, segments), style, trailing);
}

function resolveWithStyle(parts: readonly string[], style: PathStyle): ParsedPath {
  let root = "";
  let segments: string[] = [];
  let found = false;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part === undefined || part === "") continue;
    const parsed = parsePath(part, style);
    segments = [...parsed.segments, ...segments];
    if (parsed.root !== "") {
      root = parsed.root;
      found = true;
      break;
    }
  }
  if (!found) root = style === "win32" ? "" : "/";
  return { root, segments: normalizeSegments(root, segments) };
}

export function resolvePath(...parts: readonly string[]): string {
  const style: PathStyle = parts.some((part) =>
    /^[A-Za-z]:[\\/]/.test(part) || part.startsWith("\\\\") || (part.includes("\\") && !part.includes("/"))
  ) ? "win32" : "posix";
  const resolved = resolveWithStyle(parts, style);
  return formatPath(resolved.root, resolved.segments, style);
}

function relativeWithSeparator(from: string, to: string, separatorChar: "/" | "\\"): string {
  const style: PathStyle = detectStyle(from) === "win32" || detectStyle(to) === "win32" ? "win32" : "posix";
  const base = resolveWithStyle([from], style);
  const target = resolveWithStyle([to], style);
  if (base.root.toLowerCase() !== target.root.toLowerCase()) {
    return formatPath(target.root, target.segments, style).replaceAll("\\", separatorChar).replaceAll("/", separatorChar);
  }
  let common = 0;
  while (common < base.segments.length && common < target.segments.length
    && base.segments[common] === target.segments[common]) {
    common += 1;
  }
  const parts = [
    ...Array.from({ length: base.segments.length - common }, () => ".."),
    ...target.segments.slice(common),
  ];
  return parts.join(separatorChar);
}

/** Relative path with host-style separators, matching `node:path.relative`. */
export function relativePath(from: string, to: string): string {
  const style: PathStyle = detectStyle(from) === "win32" || detectStyle(to) === "win32" ? "win32" : "posix";
  return relativeWithSeparator(from, to, style === "win32" ? "\\" : "/");
}

/** Relative path with POSIX separators, as required for Git and report paths. */
export function relativePosixPath(from: string, to: string): string {
  return relativeWithSeparator(from, to, "/");
}

export function dirnamePath(path: string): string {
  const style = detectStyle(path);
  if (style === "posix" && path.startsWith("//")) return "//";
  if (style === "win32" && /^\\\\[^\\]+\\[^\\]+$/.test(path)) return path;
  const parsed = parsePath(path, style);
  if (parsed.segments.length <= 1) {
    if (parsed.root === "" || parsed.segments.length === 0) {
      if (parsed.root === "") return ".";
      return formatPath(parsed.root, [], style);
    }
    return formatPath(parsed.root, [], style);
  }
  return formatPath(parsed.root, parsed.segments.slice(0, -1), style);
}

export function basenamePath(path: string): string {
  const style = detectStyle(path);
  if (style === "win32") {
    const withoutTrailing = path.replace(/[\\/]+$/, "");
    if (withoutTrailing === "" || /^[A-Za-z]:$/.test(withoutTrailing)) return "";
    if (/^[A-Za-z]:\\+$/.test(path)) return "";
  }
  const sepRe = style === "win32" ? /[\\/]+$/ : /\/+$/;
  const trimmed = path.replace(sepRe, "");
  if (trimmed === "") return "";
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
}
