import type { ArchitectureName, HookName, Language } from "./types.js";

export interface FrameworkDescriptor {
  name: string;
  language: Language;
  fragment: string;
}

export interface LanguageDescriptor {
  name: Language;
  label: string;
  defaultFramework: string;
  frameworks: readonly FrameworkDescriptor[];
  sourceExtensions: readonly string[];
  injectionGlobs: readonly string[];
  fragment: string;
}

export interface ArchitectureDescriptor {
  name: ArchitectureName;
  fragment: string;
  directories: readonly string[];
}

export interface HookDescriptor {
  name: HookName;
  scripts: readonly string[];
  fragment: string;
  settings: "guardrails" | "internal-leaks" | "plan-guard" | null;
}

function framework(language: Language, name: string): FrameworkDescriptor {
  return { name, language, fragment: `framework.${language}.${name}` };
}

export const LANGUAGE_CATALOG: Record<Language, LanguageDescriptor> = {
  typescript: {
    name: "typescript",
    label: "TypeScript",
    defaultFramework: "plain",
    frameworks: ["next", "vite", "express", "nest", "plain"].map((name) => framework("typescript", name)),
    sourceExtensions: [".ts", ".tsx", ".mts", ".cts"],
    injectionGlobs: ["**/*.ts", "**/*.tsx", "**/*.js"],
    fragment: "language.typescript",
  },
  javascript: {
    name: "javascript",
    label: "JavaScript",
    defaultFramework: "plain",
    frameworks: ["next", "vite", "express", "plain"].map((name) => framework("javascript", name)),
    sourceExtensions: [".js", ".jsx", ".mjs", ".cjs"],
    injectionGlobs: ["**/*.js", "**/*.jsx"],
    fragment: "language.javascript",
  },
  python: {
    name: "python",
    label: "Python",
    defaultFramework: "plain",
    frameworks: ["fastapi", "django", "flask", "plain"].map((name) => framework("python", name)),
    sourceExtensions: [".py"],
    injectionGlobs: ["**/*.py"],
    fragment: "language.python",
  },
  dotnet: {
    name: "dotnet",
    label: ".NET",
    defaultFramework: "console",
    frameworks: ["aspnet-core", "blazor", "console"].map((name) => framework("dotnet", name)),
    sourceExtensions: [".cs", ".razor"],
    injectionGlobs: ["**/*.cs", "**/*.cshtml"],
    fragment: "language.dotnet",
  },
  go: {
    name: "go",
    label: "Go",
    defaultFramework: "standard",
    frameworks: [framework("go", "standard")],
    sourceExtensions: [".go"],
    injectionGlobs: ["**/*.go"],
    fragment: "language.go",
  },
};

export const ARCHITECTURE_CATALOG: Record<ArchitectureName, ArchitectureDescriptor> = {
  "modular-monolith": {
    name: "modular-monolith",
    fragment: "architecture.modular-monolith",
    directories: ["src/modules", "src/shared", "bootstrap"],
  },
  layered: {
    name: "layered",
    fragment: "architecture.layered",
    directories: ["src/api", "src/application", "src/domain", "src/infrastructure"],
  },
  microservices: {
    name: "microservices",
    fragment: "architecture.microservices",
    directories: ["services", "platform"],
  },
  "event-driven": {
    name: "event-driven",
    fragment: "architecture.event-driven",
    directories: ["producers", "consumers", "contracts"],
  },
  "web-queue-worker": {
    name: "web-queue-worker",
    fragment: "architecture.web-queue-worker",
    directories: ["web", "workers", "queue"],
  },
};

export const HOOK_CATALOG: Record<HookName, HookDescriptor> = {
  secret: {
    name: "secret",
    scripts: ["secret_scan.py"],
    fragment: "hook.secret",
    settings: "guardrails",
  },
  risky: {
    name: "risky",
    scripts: ["block_risky_commands.py"],
    fragment: "hook.risky",
    settings: "guardrails",
  },
  format: {
    name: "format",
    scripts: ["format_on_edit.py"],
    fragment: "hook.format",
    settings: "guardrails",
  },
  leak: {
    name: "leak",
    scripts: ["internal_leak_guard.py", "internal_leak_scan.py"],
    fragment: "hook.leak",
    settings: "internal-leaks",
  },
  gate: {
    name: "gate",
    scripts: [],
    fragment: "hook.gate",
    settings: null,
  },
  plan: {
    name: "plan",
    scripts: ["plan_guard.py"],
    fragment: "hook.plan",
    settings: "plan-guard",
  },
};

export const ALL_HOOKS: readonly HookName[] = ["secret", "risky", "format", "leak", "gate", "plan"];
