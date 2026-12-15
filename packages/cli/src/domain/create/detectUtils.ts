import type { Evidence, Language, ProjectInventory } from "./types.js";

export interface DetectionCandidate {
  language: Language;
  framework: string;
  name?: string;
  evidence: Evidence[];
  manifests: number;
  sources: number;
}

export function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

function isDetectablePath(path: string): boolean {
  return path.split("/").every((part) => !part.startsWith("."));
}

export function manifestPaths(inventory: ProjectInventory, matches: (path: string) => boolean): string[] {
  return Object.keys(inventory.manifests).filter((path) => isDetectablePath(path) && matches(path)).sort();
}

export function filePaths(inventory: ProjectInventory, matches: (path: string) => boolean): string[] {
  return inventory.files.filter((path) => isDetectablePath(path) && matches(path)).sort();
}

export function parsePackageJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function dependencyKeys(value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>);
}
