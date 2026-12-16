import { ARCHITECTURES, LANGUAGES, type ArchitectureName, type HookName, type Language } from "./types.js";
import { HOOK_NAMES } from "./types.js";
import { LANGUAGE_CATALOG } from "./catalog.js";

export function parseLanguage(raw: string): Language | undefined {
  return (LANGUAGES as readonly string[]).includes(raw) ? (raw as Language) : undefined;
}

export function parseArchitecture(raw: string): ArchitectureName | "auto" | undefined {
  if (raw === "auto") return "auto";
  return (ARCHITECTURES as readonly string[]).includes(raw) ? (raw as ArchitectureName) : undefined;
}

export function isHookName(raw: string): raw is HookName {
  return (HOOK_NAMES as readonly string[]).includes(raw);
}

export function frameworksFor(language: Language): readonly string[] {
  return LANGUAGE_CATALOG[language].frameworks.map((entry) => entry.name);
}

export function languageForFramework(framework: string): Language | undefined {
  for (const language of LANGUAGES) {
    if (frameworksFor(language).includes(framework)) return language;
  }
  return undefined;
}

export function isFrameworkFor(language: Language, framework: string): boolean {
  return frameworksFor(language).includes(framework);
}

export function frameworkFragment(language: Language, framework: string): string {
  return LANGUAGE_CATALOG[language].frameworks.find((entry) => entry.name === framework)?.fragment
    ?? `framework.${language}.${framework}`;
}
