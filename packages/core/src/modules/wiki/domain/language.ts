const KNOWN_LANGUAGES: Record<string, [string, string]> = {
  en: ["English", "en"],
  ja: ["Japanese", "ja"],
  zh: ["Chinese (Simplified)", "zh-CN"],
  "zh-cn": ["Chinese (Simplified)", "zh-CN"],
  "zh-hans": ["Chinese (Simplified)", "zh-CN"],
  "zh-tw": ["Chinese (Traditional)", "zh-TW"],
  "zh-hant": ["Chinese (Traditional)", "zh-TW"],
  ko: ["Korean", "ko"],
  vi: ["Vietnamese", "vi"],
  th: ["Thai", "th"],
  id: ["Indonesian", "id"],
  fr: ["French", "fr"],
  de: ["German", "de"],
  es: ["Spanish", "es"],
  pt: ["Portuguese", "pt"],
  "pt-br": ["Portuguese (Brazil)", "pt-BR"],
  it: ["Italian", "it"],
  nl: ["Dutch", "nl"],
  pl: ["Polish", "pl"],
  ru: ["Russian", "ru"],
  uk: ["Ukrainian", "uk"],
  tr: ["Turkish", "tr"],
  ar: ["Arabic", "ar"],
  hi: ["Hindi", "hi"],
};

const NAME_TO_CODE: Record<string, string> = {};
for (const [code, [name]] of Object.entries(KNOWN_LANGUAGES)) NAME_TO_CODE[name.toLowerCase()] = code;
NAME_TO_CODE.chinese = "zh";
NAME_TO_CODE.portuguese = "pt";

function lookup(language: string): [string, string] | undefined {
  const key = language.trim().toLowerCase().replaceAll("_", "-");
  if (key in KNOWN_LANGUAGES) return KNOWN_LANGUAGES[key];
  const byName = NAME_TO_CODE[key];
  return byName ? KNOWN_LANGUAGES[byName] : undefined;
}

export function normalizeLanguage(language: string | null | undefined): string | null {
  if (language === null || language === undefined || language.trim() === "") return null;
  const known = lookup(language);
  const name = known ? known[0] : language.trim();
  return name === "English" ? null : name;
}

export function languageTag(language: string | null | undefined): string {
  if (!language) return "en";
  return lookup(language)?.[1] ?? "en";
}

export const LANGUAGE_DIRECTIVE = `<OUTPUT_LANGUAGE>
Write ALL documentation prose in {language}: page titles, headings, paragraphs, lists, table text, Mermaid node/edge labels and captions.
Keep code, identifiers, file paths, CLI commands and API names exactly as they are.
Filenames, module names and link targets are fixed identifiers: never translate or rename them. Save the page under exactly the \`.md\` path named above, even when it differs from a package or directory name; keep sub-module names as given; link to other pages by their exact \`<module name>.md\` file name (with its relative folder path when pages live in folders), e.g. \`[text](<exact module name>.md)\`. Only the visible link text may be translated.
Start each page with a single \`# \` heading that is the page title in {language}.
</OUTPUT_LANGUAGE>`;

export function formatLanguageDirective(language: string | null | undefined): string {
  const name = normalizeLanguage(language);
  return name ? LANGUAGE_DIRECTIVE.replaceAll("{language}", name) : "";
}

export function resolveUpdateLanguage(stored: string | null | undefined, requested: string | null | undefined, known = true): string | null {
  if (!known) return requested === null || requested === undefined ? null : normalizeLanguage(requested);
  const storedName = normalizeLanguage(stored);
  if (requested !== null && requested !== undefined && normalizeLanguage(requested) !== storedName) {
    throw new Error(`These docs were generated in ${storedName ?? "English"}, but --language asks for ${normalizeLanguage(requested) ?? "English"}. An incremental update cannot switch language; rerun without --update to regenerate the docs in the new language.`);
  }
  return storedName;
}
