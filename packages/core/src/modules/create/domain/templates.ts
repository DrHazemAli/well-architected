import { InputError } from "../../../kernel/errors.js";
import type { LoadedTemplates, ProjectManifest, SkeletonFile, TemplateSource } from "./types.js";

function fail(message: string): never {
  throw new InputError("invalid-template", message, "Reinstall the package or check templates/project/manifest.json.");
}

export function isSafeRelativePath(path: string): boolean {
  if (path.trim() === "" || path.startsWith("/") || path.startsWith("\\") || path.includes("\0")) return false;
  if (/^[A-Za-z]:/.test(path)) return false;
  const parts = path.split(/[\\/]/);
  return parts.every((part) => part !== "" && part !== "." && part !== "..");
}

function recordOfStrings(value: unknown, label: string): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${label} must be an object`);
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== "string" || !isSafeRelativePath(entry)) fail(`${label}.${key} must be a safe relative path`);
    result[key] = entry;
  }
  return result;
}

export function parseProjectManifest(raw: unknown): ProjectManifest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) fail("manifest must be an object");
  const value = raw as Record<string, unknown>;
  if (value.schema_version !== 1) fail("manifest schema_version must be 1");
  const manifest: ProjectManifest = {
    schema_version: 1,
    documents: recordOfStrings(value.documents, "documents"),
    fragments: recordOfStrings(value.fragments, "fragments"),
    architecture_roots: recordOfStrings(value.architecture_roots, "architecture_roots"),
    framework_roots: recordOfStrings(value.framework_roots, "framework_roots"),
  };
  for (const required of ["readme", "agents", "cookbook", "adr", "project", "policies"]) {
    if (manifest.documents[required] === undefined) fail(`manifest is missing document "${required}"`);
  }
  return manifest;
}

export async function loadTemplates(source: TemplateSource): Promise<LoadedTemplates> {
  const manifest = parseProjectManifest(await source.readManifest());
  const documents: Record<string, string> = {};
  for (const [key, path] of Object.entries(manifest.documents)) documents[key] = await source.read(path);
  const fragments: Record<string, string> = {};
  for (const [key, path] of Object.entries(manifest.fragments)) fragments[key] = await source.read(path);
  return { manifest, documents, fragments };
}

export async function loadSkeletonFiles(
  source: TemplateSource,
  root: string,
): Promise<SkeletonFile[]> {
  if (!isSafeRelativePath(root)) fail(`unsafe skeleton root: ${root}`);
  const files = await source.listFiles(root);
  const result: SkeletonFile[] = [];
  for (const file of files) {
    if (!isSafeRelativePath(file)) fail(`unsafe skeleton file: ${file}`);
    const destination = file.endsWith(".tmpl") ? file.slice(0, -5) : file;
    if (!isSafeRelativePath(destination)) fail(`unsafe skeleton destination: ${destination}`);
    result.push({ destination, templatePath: `${root}/${file}` });
  }
  return result;
}

export async function readSkeletonContents(
  source: TemplateSource,
  files: readonly SkeletonFile[],
): Promise<Array<{ destination: string; content: string }>> {
  const result: Array<{ destination: string; content: string }> = [];
  for (const file of files) {
    result.push({ destination: file.destination, content: await source.read(file.templatePath) });
  }
  return result;
}
