import type { CallRelationship, WikiNode, WikiSourceFile } from "../types.js";
import {
  dedupeRelationships,
  extractCallSites,
  isKeyword,
  linesOf,
  makeNode,
  matchBrace,
  parseParameters,
  tokenize,
} from "./common.js";
import { analyzeGoFile, resolveGoGlobally } from "./go.js";
import { analyzeRustFile } from "./rust.js";
import { analyzeScalaFile } from "./scala.js";
import { analyzeRubyFile } from "./ruby.js";
import { analyzeDartFile, resolveDartGlobally } from "./dart.js";
import { analyzeZigFile } from "./zig.js";
import { analyzeLeanFile, resolveLeanGlobally } from "./lean.js";
import { analyzeCFile } from "./c.js";
import { analyzeJavaScriptFile, analyzeTypeScriptFile } from "./js.js";
import { analyzeVueFile } from "./vue.js";
import { analyzePythonFile } from "./python.js";
import { analyzeJavaFile, analyzeCsharpFile } from "./jvm.js";
import { analyzeKotlinFile } from "./kotlin.js";
import { analyzePhpFile } from "./php.js";

export type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

export const CODE_EXTENSIONS: Record<string, string> = {
  ".py": "python", ".pyx": "python", ".js": "javascript", ".jsx": "javascript",
  ".mjs": "javascript", ".cjs": "javascript", ".ts": "typescript", ".tsx": "typescript",
  ".java": "java", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".c++": "cpp",
  ".hpp": "cpp", ".hxx": "cpp", ".h++": "cpp", ".c": "c", ".h": "c",
  ".rs": "rust", ".go": "go", ".php": "php", ".rb": "ruby", ".kt": "kotlin",
  ".kts": "kotlin", ".scala": "scala", ".sc": "scala", ".dart": "dart",
  ".cs": "csharp", ".zig": "zig", ".lean": "lean", ".vue": "vue",
};

export const PACK_GRAMMARS = ["dart", "go", "javascript", "lean", "typescript", "vue", "zig"] as const;

export const SUPPORTED_LANGUAGES = [
  "python", "javascript", "typescript", "java", "csharp", "c", "cpp", "php", "ruby",
  "go", "rust", "kotlin", "scala", "dart", "zig", "lean", "vue",
] as const;

export function languageForPath(path: string): string | undefined {
  const lower = path.toLowerCase();
  if (lower.endsWith("dockerfile") || lower.endsWith(".dockerfile")) return "dockerfile";
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return undefined;
  return CODE_EXTENSIONS[lower.slice(dot)];
}

function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

function blockEndLine(text: string, offset: number, language: string): number {
  const tokens = tokenize(text);
  let startIndex = tokens.findIndex((token) => token.start >= offset);
  if (startIndex < 0) startIndex = tokens.length - 1;
  let open = -1;
  for (let i = startIndex; i < tokens.length; i += 1) {
    const textToken = tokens[i]!.text;
    if (textToken === "{" || (language === "python" && textToken === ":")) { open = i; break; }
    if (language === "javascript" || language === "typescript" || language === "dart") {
      if (textToken === "=>" || textToken === ";" || textToken === "}") {
        if (textToken === "=>") {
          const next = tokens[i + 1];
          if (next?.text === "{") { open = i + 1; break; }
          return tokens[i]!.line;
        }
        return tokens[i]!.line;
      }
    }
    if (textToken === ";" || textToken === "}") return tokens[i]!.line;
  }
  if (open < 0) return lineAtOffset(text, offset);
  if (language === "python") {
    const startLine = tokens[open]!.line;
    const lines = linesOf(text);
    const baseIndent = (lines[startLine - 1] ?? "").match(/^\s*/)?.[0].length ?? 0;
    let end = startLine;
    for (let line = startLine + 1; line <= lines.length; line += 1) {
      const raw = lines[line - 1] ?? "";
      if (raw.trim() === "") continue;
      const indent = raw.match(/^\s*/)?.[0].length ?? 0;
      if (indent <= baseIndent) break;
      end = line;
    }
    return end;
  }
  if (tokens[open]!.text === "{" || tokens[open]!.text === ":") {
    const closeIndex = tokens[open]!.text === "{" ? matchBrace(tokens, open) : open;
    return tokens[closeIndex]?.line ?? tokens[open]!.line;
  }
  return tokens[open]!.line;
}

function enclosingType(types: readonly WikiNode[], line: number): WikiNode | undefined {
  return types
    .filter((type) => type.start_line <= line && type.end_line >= line)
    .sort((a, b) => (b.start_line - a.start_line) || (a.end_line - b.end_line))[0];
}

function parseImports(relativePath: string, text: string, language: string): WikiImport[] {
  const imports: WikiImport[] = [];
  const lines = linesOf(text);
  lines.forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (language === "javascript" || language === "typescript") {
      let match = /^import\s+(?:type\s+)?(.*?)\s+from\s+["']([^"']+)["']/.exec(trimmed);
      if (match) {
        const clause = match[1]!.trim();
        const source = match[2]!;
        const named = /\{([^}]*)\}/.exec(clause);
        if (named) {
          for (const item of named[1]!.split(",")) {
            const pieces = item.trim().split(/\s+as\s+/);
            const imported = pieces[0]!.trim();
            if (imported !== "") imports.push({ source, imported, local: (pieces[1] ?? imported).trim(), line });
          }
        }
        const defaultMatch = /^(\w+)(?:\s*,|$)/.exec(clause);
        if (defaultMatch) imports.push({ source, local: defaultMatch[1]!, line });
      }
      match = /^(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*["']([^"']+)["']\s*\)/.exec(trimmed);
      if (match) imports.push({ source: match[2]!, local: match[1]!, line });
    } else if (language === "python") {
      let match = /^from\s+(\.*)([\w.]*)\s+import\s+(.+)$/.exec(trimmed);
      if (match) {
        const source = `${match[1] ?? ""}${match[2] ?? ""}`;
        for (const item of (match[3] ?? "").split(",")) {
          const pieces = item.trim().split(/\s+as\s+/);
          if (pieces[0] === "*") continue;
          imports.push({ source, imported: pieces[0]!.trim(), local: (pieces[1] ?? pieces[0]!).trim(), line });
        }
      }
      match = /^import\s+([\w.]+)(?:\s+as\s+(\w+))?/.exec(trimmed);
      if (match) imports.push({ source: match[1]!, local: match[2] ?? match[1]!.split(".")[0], line });
    } else if (language === "go") {
      const match = /^(?:import\s+)?(?:(\w+)\s+)?["`]([^"`]+)["`]/.exec(trimmed);
      if (match && (trimmed.startsWith("import") || trimmed.startsWith('"') || trimmed.startsWith("`"))) {
        const source = match[2]!;
        imports.push({ source, local: match[1] ?? source.split("/").pop()!, line });
      }
    } else if (language === "java" || language === "kotlin" || language === "scala") {
      const match = /^import\s+([\w.*]+)/.exec(trimmed);
      if (match) {
        const full = match[1]!;
        imports.push({ source: full, imported: full.split(".").pop(), local: full.split(".").pop(), line });
      }
    } else if (language === "csharp") {
      const match = /^using\s+(?:static\s+)?([\w.]+)\s*;/.exec(trimmed);
      if (match) imports.push({ source: match[1]!, line });
    } else if (language === "php") {
      const match = /^use\s+([\\\w]+)(?:\s+as\s+(\w+))?/.exec(trimmed);
      if (match) {
        const full = match[1]!.replaceAll("\\", ".");
        imports.push({ source: full, imported: full.split(".").pop(), local: match[2] ?? full.split(".").pop(), line });
      }
    } else if (language === "ruby") {
      const match = /^require(?:_relative)?\s+["']([^"']+)["']/.exec(trimmed);
      if (match) imports.push({ source: match[1]!, local: match[1]!.split("/").pop()!.replace(/\.[^.]+$/, ""), line });
    } else if (language === "dart") {
      const match = /^(?:import|export|part)\s+["']([^"']+)["']/.exec(trimmed);
      if (match) imports.push({ source: match[1]!, local: match[1]!.split("/").pop()!.replace(/\.dart$/, ""), line });
      const prefix = /\bas\s+(\w+)/.exec(trimmed);
      if (match && prefix) imports[imports.length - 1]!.local = prefix[1];
    } else if (language === "rust") {
      const match = /^use\s+([\w:]+)/.exec(trimmed);
      if (match) {
        const full = match[1]!;
        imports.push({ source: full, imported: full.split("::").pop(), local: full.split("::").pop(), line });
      }
    } else if (language === "lean") {
      const match = /^import\s+(\S+)/.exec(trimmed);
      if (match) imports.push({ source: match[1]!, local: match[1]!.split(".").pop()!, line });
    } else if (language === "vue") {
      // Imports parsed from the embedded script block by analyzeFile.
    }
    void relativePath;
  });
  return imports;
}

function scanGeneric(
  relativePath: string,
  text: string,
  language: string,
  config: {
    typePatterns: RegExp[];
    functionPatterns: RegExp[];
    methodInsideClassOnly?: boolean;
    includePattern?: RegExp;
  },
): { nodes: WikiNode[]; relationships: CallRelationship[] } {
  const lines = linesOf(text);
  const types: WikiNode[] = [];
  const nodes: WikiNode[] = [];
  const relationships: CallRelationship[] = [];

  const addType = (match: RegExpExecArray, kind: string): void => {
    const name = match.groups?.name ?? match[1];
    if (!name || isKeyword(name)) return;
    const startLine = lineAtOffset(text, match.index);
    const endLine = blockEndLine(text, match.index, language);
    const bases = (match.groups?.bases ?? "")
      .split(/[,\s]+/)
      .map((part) => part.trim())
      .filter((part) => part !== "" && !["extends", "implements", "with", ":", "public", "private", "protected", "abstract", "final", "sealed", "base"].includes(part));
    const node = makeNode({
      relativePath,
      name,
      componentType: kind,
      nodeType: kind,
      language,
      lines,
      startLine,
      endLine,
      baseClasses: bases,
    });
    types.push(node);
    nodes.push(node);
  };

  for (const pattern of config.typePatterns) {
    const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const kind = (match.groups?.kind ?? match[1] ?? "class").trim();
      const effectiveKind = language === "rust" && kind === "impl" ? "class" : kind;
      addType(match, effectiveKind);
      if (match[0].length === 0) re.lastIndex += 1;
    }
  }

  const seen = new Set<string>();
  for (const pattern of config.functionPatterns) {
    const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const name = (match.groups?.name ?? match[1] ?? "").trim();
      if (name === "" || isKeyword(name)) continue;
      const startLine = lineAtOffset(text, match.index);
      const container = enclosingType(types, startLine);
      if (config.methodInsideClassOnly && container === undefined) continue;
      const receiver = match.groups?.receiver?.replace(/[()*&\s]/g, "") ?? "";
      const owner = receiver !== "" ? receiver : container?.name;
      const isMethod = owner !== undefined && owner !== "";
      const logical = isMethod ? `${owner}.${name}` : name;
      const id = `${relativePath}::${logical}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const endLine = blockEndLine(text, match.index, language);
      const paramsRaw = match.groups?.params ?? "";
      const node = makeNode({
        relativePath,
        name: logical,
        logicalName: logical,
        componentType: isMethod ? "method" : "function",
        nodeType: isMethod ? "method" : "function",
        language,
        lines,
        startLine,
        endLine,
        parameters: parseParameters(paramsRaw),
        className: isMethod ? owner : null,
        qualifiedName: logical,
      });
      if (isMethod && container !== undefined) {
        const containerId = `${relativePath}::${container.name}`;
        relationships.push({ caller: node.id, callee: containerId, is_resolved: true });
      }
      nodes.push(node);
      const callSource = lines.slice(node.start_line - 1, node.end_line).join("\n");
      for (const call of extractCallSites(callSource, node.id, { startLineOffset: node.start_line - 1 })) {
        relationships.push(call);
      }
    }
  }
  return { nodes, relationships };
}

const GENERIC_SPECS: Record<string, {
  typePatterns: RegExp[];
  functionPatterns: RegExp[];
  methodInsideClassOnly?: boolean;
}> = {
  javascript: {
    typePatterns: [/\b(?<kind>class|interface)\s+(?<name>[A-Za-z_$][\w$]*)(?:\s+extends\s+(?<bases>[\w$.]+))?/g],
    functionPatterns: [
      /\b(?:async\s+)?function\s+(?<name>[A-Za-z_$][\w$]*)\s*\((?<params>[^)]*)\)/g,
      /\b(?:const|let|var)\s+(?<name>[A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\((?<params>[^)]*)\)\s*=>/g,
      /^\s*(?:async\s+)?(?<name>[A-Za-z_$][\w$]*)\s*\((?<params>[^)]*)\)\s*\{/gm,
    ],
  },
  typescript: {
    typePatterns: [
      /\b(?<kind>class|interface|enum)\s+(?<name>[A-Za-z_$][\w$]*)(?:\s+extends\s+(?<bases>[\w$.]+))?/g,
      /\btype\s+(?<name>[A-Za-z_$][\w$]*)\s*=/g,
    ],
    functionPatterns: [
      /\b(?:export\s+)?(?:async\s+)?function\s+(?<name>[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\((?<params>[^)]*)\)/g,
      /\b(?:const|let|var)\s+(?<name>[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\((?<params>[^)]*)\)\s*(?::[^=]+)?=>/g,
      /^\s*(?:public\s+|private\s+|protected\s+|static\s+|async\s+|override\s+)*(?<name>[A-Za-z_$][\w$]*)\s*\((?<params>[^)]*)\)\s*(?::[^{]+)?\{/gm,
    ],
  },
  java: {
    typePatterns: [/\b(?<kind>class|interface|enum|record|@interface)\s+(?<name>[A-Za-z_$][\w$]*)(?:\s+extends\s+(?<bases>[\w.<>, ]+))?/g],
    functionPatterns: [
      /^\s*(?:public|private|protected|static|final|abstract|synchronized|native|default|\s)*(?:<[^>]+>\s*)?(?:[\w<>\[\],.?]+\s+)?(?<name>[A-Za-z_$][\w$]*)\s*\((?<params>[^)]*)\)\s*(?:throws [^{]+)?\{/gm,
    ],
  },
  csharp: {
    typePatterns: [/\b(?<kind>class|interface|struct|enum|record|delegate)\s+(?<name>[A-Za-z_$][\w$]*)(?:\s*:\s*(?<bases>[^{]+))?/g],
    functionPatterns: [
      /^\s*(?:public|private|protected|internal|static|virtual|override|abstract|sealed|async|extern|partial|unsafe|\s)+[\w<>\[\],.?]+\s+(?<name>[A-Za-z_$][\w$]*)\s*\((?<params>[^)]*)\)\s*\{/gm,
      /^\s*(?:public|private|protected|internal)?\s*(?<name>[A-Z][A-Za-z0-9_]*)\s*\((?<params>[^)]*)\)\s*(?::\s*base\([^)]*\))?\s*\{/gm,
    ],
  },
  c: {
    typePatterns: [/\b(?<kind>struct|union|enum)\s+(?<name>[A-Za-z_]\w*)\s*(?<bases>\{[^}]*\})?/g],
    functionPatterns: [
      /^[\w\s*]+?\b(?<name>[A-Za-z_]\w*)\s*\((?<params>[^;{}]*)\)\s*(?:\n\s*)?\{/gm,
    ],
  },
  cpp: {
    typePatterns: [/\b(?<kind>class|struct|union|enum)\s+(?<name>[A-Za-z_]\w*)(?:\s*:\s*(?<bases>[^{;]+))?/g],
    functionPatterns: [
      /^[\w\s:<>,*&~]+?\b(?<name>[A-Za-z_~]\w*)\s*\((?<params>[^;{}]*)\)\s*(?:const\s*)?(?:noexcept\s*)?\{/gm,
    ],
  },
  kotlin: {
    typePatterns: [/\b(?<kind>class|interface|object|enum class|data class|sealed class)\s+(?<name>[A-Za-z_]\w*)(?:\s*:\s*(?<bases>[^{]+))?/g],
    functionPatterns: [
      /\bfun\s+(?<name>[A-Za-z_]\w*)\s*\((?<params>[^)]*)\)/g,
      /^\s*(?:constructor|init)\s*\((?<params>[^)]*)\)\s*\{/gm,
    ],
  },
  php: {
    typePatterns: [/\b(?<kind>class|interface|trait|enum)\s+(?<name>[A-Za-z_]\w*)(?:\s+extends\s+(?<bases>[\w\\, ]+))?/g],
    functionPatterns: [
      /\bfunction\s+(?<name>[A-Za-z_]\w*)\s*\((?<params>[^)]*)\)/g,
    ],
  },
  scala: {
    typePatterns: [/\b(?<kind>class|object|trait|enum)\s+(?<name>[A-Za-z_]\w*)(?:\s+extends\s+(?<bases>[\w., \[\]]+))?/g],
    functionPatterns: [
      /\bdef\s+(?<name>[A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:\((?<params>[^)]*)\))?\s*(?::[^=]+)?=/g,
    ],
  },
  rust: {
    typePatterns: [
      /\b(?<kind>struct|enum|union|trait)\s+(?<name>[A-Za-z_]\w*)/g,
      /\bimpl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?(?<name>[A-Za-z_]\w*)/g,
    ],
    functionPatterns: [
      /\bfn\s+(?<name>[A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\((?<params>[^)]*)\)/g,
    ],
  },
  dart: {
    typePatterns: [
      /\b(?<kind>class|mixin|extension|enum)\s+(?<name>[A-Za-z_]\w*)(?:\s+extends\s+(?<bases>[\w, <>]+))?/g,
    ],
    functionPatterns: [
      /^\s*(?:[\w<>?,\s]+\s+)?(?<name>[A-Za-z_]\w*)\s*\((?<params>[^)]*)\)\s*(?:async\s*)?(?:\{|=>)/gm,
    ],
  },
  go: {
    typePatterns: [/\btype\s+(?<name>[A-Za-z_]\w*)\s+(?<kind>struct|interface|\w+)/g],
    functionPatterns: [
      /\bfunc\s+(?:\((?<receiver>[^)]*)\)\s*)?(?<name>[A-Za-z_]\w*)\s*\((?<params>[^)]*)\)/g,
    ],
  },
  zig: {
    typePatterns: [
      /\bconst\s+(?<name>[A-Za-z_]\w*)\s*=\s*(?<kind>struct|enum|union|opaque)\b/g,
    ],
    functionPatterns: [
      /\bfn\s+(?<name>[A-Za-z_]\w*)\s*\((?<params>[^)]*)\)/g,
    ],
  },
};

function analyzeFileInternal(relativePath: string, text: string, language: string, projectFiles?: readonly WikiSourceFile[]): AnalyzedFile {
  if (language === "go") return analyzeGoFile(relativePath, text);
  if (language === "rust") return analyzeRustFile(relativePath, text);
  if (language === "scala") return analyzeScalaFile(relativePath, text);
  if (language === "ruby") return analyzeRubyFile(relativePath, text);
  if (language === "dart") return analyzeDartFile(relativePath, text);
  if (language === "zig") return analyzeZigFile(relativePath, text, projectFiles);
  if (language === "lean") return analyzeLeanFile(relativePath, text);
  if (language === "c") return analyzeCFile(relativePath, text, "c");
  if (language === "cpp") return analyzeCFile(relativePath, text, "cpp");
  if (language === "javascript") return analyzeJavaScriptFile(relativePath, text, "javascript");
  if (language === "typescript") return analyzeTypeScriptFile(relativePath, text);
  if (language === "python") return analyzePythonFile(relativePath, text);
  if (language === "java") return analyzeJavaFile(relativePath, text);
  if (language === "csharp") return analyzeCsharpFile(relativePath, text);
  if (language === "kotlin") return analyzeKotlinFile(relativePath, text);
  if (language === "php") return analyzePhpFile(relativePath, text);
  if (language === "vue") return analyzeVueFile(relativePath, text, projectFiles ?? []);
  const spec = GENERIC_SPECS[language];
  if (!spec) {
    return { relative_path: relativePath, language, nodes: [], relationships: [], imports: [] };
  }
  if (language === "go" && (relativePath.endsWith("_test.go") || relativePath.split("/").includes("vendor"))) {
    return { relative_path: relativePath, language, nodes: [], relationships: [], imports: parseImports(relativePath, text, language) };
  }
  if (language === "dart" && /\.(?:g|freezed|gr|mocks|gen|pb|pbenum|pbjson|pbgrpc|chopper)\.dart$/.test(relativePath)) {
    return { relative_path: relativePath, language, nodes: [], relationships: [], imports: [] };
  }
  const analyzed = scanGeneric(relativePath, text, language, spec);
  const nodes = analyzed.nodes;
  const relationships = analyzed.relationships;
  // Go receiver type / Dart Flutter classification / special ids.
  if (language === "go") {
    for (const node of nodes) {
      if (node.component_type === "function") {
        const receiver = /func\s+\([^)]*\*?\s*([A-Za-z_]\w*)[^)]*\)/.exec(text.slice(node.start_line > 1 ? text.indexOf(
          linesOf(text)[node.start_line - 1] ?? ""
        ) : 0));
        void receiver;
      }
    }
  }
  if (language === "dart") {
    for (const node of nodes) {
      if (node.component_type === "class") {
        if (/extends\s+(?:StatelessWidget|StatefulWidget|ConsumerWidget|ConsumerStatefulWidget|HookWidget)\b/.test(text)) {
          node.node_type = "widget";
          node.display_name = `widget ${node.name}`;
        } else if (/extends\s+(?:State|ConsumerState)\b/.test(text)) {
          node.node_type = "state";
        } else if (/extends\s+(?:Notifier|AsyncNotifier|ChangeNotifier|ValueNotifier)\b/.test(text)) {
          node.node_type = "notifier";
        }
      }
    }
  }
  return {
    relative_path: relativePath,
    language,
    nodes,
    relationships: dedupeRelationships(relationships),
    imports: parseImports(relativePath, text, language),
  };
}

export function analyzeFile(relativePath: string, text: string, language: string, projectFiles?: readonly WikiSourceFile[]): AnalyzedFile {
  return analyzeFileInternal(relativePath, text, language, projectFiles);
}

/** Analyze all supported files, resolve symbols deterministically and return graph nodes + edges. */
export function analyzeSourceFiles(
  files: readonly WikiSourceFile[],
  projectFiles: readonly WikiSourceFile[] = [],
): {
  nodes: WikiNode[];
  relationships: CallRelationship[];
  analyzed: AnalyzedFile[];
} {
  const analyzed = files.map((file) => analyzeFile(file.relative_path, file.content, file.language, files));
  const byId = new Map<string, WikiNode>();
  const byFile = new Map<string, WikiNode[]>();
  const importsByFile = new Map<string, WikiImport[]>();
  for (const unit of analyzed) {
    importsByFile.set(unit.relative_path, unit.imports);
    for (const node of unit.nodes) {
      byId.set(node.id, node);
      const list = byFile.get(node.relative_path) ?? [];
      list.push(node);
      byFile.set(node.relative_path, list);
    }
  }
  const allNodes = [...byId.values()];
  const goResolution = resolveGoGlobally(analyzed, byId, allNodes, projectFiles.length > 0 ? projectFiles : files);
  const dartResolution = resolveDartGlobally(analyzed, byId, allNodes, projectFiles.length > 0 ? projectFiles : files);
  const leanResolution = resolveLeanGlobally(analyzed, allNodes, projectFiles.length > 0 ? projectFiles : files);
  const byName = new Map<string, WikiNode[]>();
  const byFileAndName = new Map<string, WikiNode[]>();
  const byDirAndName = new Map<string, WikiNode[]>();
  for (const node of allNodes) {
    for (const key of [node.name, node.name.split(".").pop() ?? node.name, node.qualified_name ?? node.name]) {
      if (key === "") continue;
      const list = byName.get(key) ?? [];
      list.push(node);
      byName.set(key, list);
    }
    const fileKey = `${node.relative_path}\u0000${node.name}`;
    byFileAndName.set(fileKey, [...(byFileAndName.get(fileKey) ?? []), node]);
    const dir = node.relative_path.includes("/") ? node.relative_path.slice(0, node.relative_path.lastIndexOf("/")) : "";
    const dirKey = `${dir}\u0000${node.name.split(".").pop()}`;
    byDirAndName.set(dirKey, [...(byDirAndName.get(dirKey) ?? []), node]);
  }
  const resolveImportFile = (fromFile: string, source: string): string | undefined => {
    let candidate = source;
    if (candidate.startsWith("@/")) candidate = `src/${candidate.slice(2)}`;
    else if (candidate.startsWith(".")) {
      const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
      const joined = `${dir}/${candidate}`;
      const parts = joined.split("/").reduce<string[]>((acc, part) => {
        if (part === "" || part === ".") return acc;
        if (part === "..") acc.pop(); else acc.push(part);
        return acc;
      }, []);
      candidate = parts.join("/");
    } else {
      const mod = source.replaceAll(".", "/");
      candidate = mod;
    }
    const strippedJs = candidate.replace(/\.(?:mjs|cjs|jsx|js)$/, "");
    const candidates = [
      candidate,
      ...(strippedJs !== candidate ? [strippedJs, `${strippedJs}.ts`, `${strippedJs}.tsx`] : []),
      ...Object.keys(CODE_EXTENSIONS).map((ext) => `${candidate}${ext}`),
      ...Object.keys(CODE_EXTENSIONS).map((ext) => `${candidate}/index${ext}`),
      ...Object.keys(CODE_EXTENSIONS).map((ext) => `${candidate}/__init__${ext}`),
    ];
    return candidates.find((path) => byFile.has(path));
  };
  const importTargets = new Map<string, Map<string, WikiNode>>();
  for (const unit of analyzed) {
    const map = new Map<string, WikiNode>();
    for (const imp of unit.imports) {
      const targetFile = resolveImportFile(unit.relative_path, imp.source);
      if (targetFile === undefined) continue;
      const targetNodes = byFile.get(targetFile) ?? [];
      if (imp.imported !== undefined) {
        const found = targetNodes.find((node) => node.name === imp.imported || node.name.split(".").pop() === imp.imported);
        if (found && imp.local) map.set(imp.local, found);
      } else if (imp.local) {
        const found = targetNodes.find((node) => node.name === imp.local || node.name.endsWith(`.${imp.local}`));
        if (found) map.set(imp.local, found);
      }
    }
    importTargets.set(unit.relative_path, map);
  }

  const relationships: CallRelationship[] = [];
  const resolvedEdges = new Set<string>();
  const noise = new Set([
    "if", "for", "while", "switch", "catch", "return", "print", "println", "printf", "console",
    "assert", "len", "str", "int", "float", "bool", "list", "dict", "set", "tuple", "range",
    "super", "require", "include", "import", "typeof", "sizeof", "push", "pop", "map", "filter",
    "join", "split", "format", "append", "trim", "size", "length", "toString", "equals", "hashCode",
    "await", "async", "new", "make", "append", "panic", "recover", "delete", "close", "copy",
  ]);
  for (const unit of analyzed) {
    const fileImports = importTargets.get(unit.relative_path) ?? new Map<string, WikiNode>();
    for (const raw of unit.relationships) {
      const caller = byId.get(raw.caller);
      if (!caller) continue;
      if (byId.has(raw.callee)) {
        const key = `${caller.id}\u0000${raw.callee}`;
        if (!resolvedEdges.has(key)) {
          resolvedEdges.add(key);
          relationships.push({ ...raw, is_resolved: true });
        }
        continue;
      }
      if (raw.is_resolved) continue;
      if (unit.language === "lean") {
        continue; // Lean relationships are resolved globally below.
      }
      if (unit.language === "zig") {
        const key = `${caller.id}\u0000${raw.callee}`;
        if (!resolvedEdges.has(key)) {
          resolvedEdges.add(key);
          relationships.push({ caller: caller.id, callee: raw.callee, call_line: raw.call_line ?? null, is_resolved: raw.is_resolved });
        }
        continue;
      }
      if (unit.language === "dart") {
        const dartTargets = dartResolution.byRawKey.get(`${caller.id}\u0000${raw.callee}`);
        if (dartTargets && dartTargets.length > 0) {
          for (const targetId of dartTargets) {
            if (targetId === caller.id) continue;
            const key = `${caller.id}\u0000${targetId}`;
            if (resolvedEdges.has(key)) continue;
            resolvedEdges.add(key);
            relationships.push({ caller: caller.id, callee: targetId, call_line: raw.call_line ?? null, is_resolved: true });
          }
        }
        continue;
      }
      if (unit.language === "go") {
        const goTargets = goResolution.byRawKey.get(`${caller.id}\u0000${raw.callee}`);
        if (goTargets && goTargets.length > 0) {
          for (const targetId of goTargets) {
            if (targetId === caller.id) continue;
            const key = `${caller.id}\u0000${targetId}`;
            if (resolvedEdges.has(key)) continue;
            resolvedEdges.add(key);
            relationships.push({ caller: caller.id, callee: targetId, call_line: raw.call_line ?? null, is_resolved: true });
          }
          continue;
        }
        // Do not let the generic resolver guess unresolved Go member calls globally.
        const baseNameGo = raw.callee.split(".").pop() ?? raw.callee;
        if (raw.callee.includes(".") || raw.callee.includes("::")) {
          const unresolvedKey = `${caller.id}\u0000${raw.callee}`;
          if (!resolvedEdges.has(unresolvedKey)) {
            resolvedEdges.add(unresolvedKey);
            relationships.push({ ...raw, is_resolved: false });
          }
          continue;
        }
        void baseNameGo;
      }
      let callee = raw.callee.replace(/^self\./, "").replace(/^this\./, "").replace(/^cls\./, "");
      if (callee === "") continue;
      const baseName = callee.split(".").pop() ?? callee;
      if (isKeyword(baseName)) continue;
      let target: WikiNode | undefined;
      if (callee.includes(".")) {
        const owner = callee.slice(0, callee.lastIndexOf(".")).split(".").pop() ?? "";
        target = byFileAndName.get(`${caller.relative_path}\u0000${owner}.${baseName}`)?.[0]
          ?? byFileAndName.get(`${caller.relative_path}\u0000${callee}`)?.[0]
          ?? (caller.class_name ? byFileAndName.get(`${caller.relative_path}\u0000${caller.class_name}.${baseName}`)?.[0] : undefined)
          ?? (importTargets.get(caller.relative_path)?.get(owner) !== undefined
            ? byFileAndName.get(`${importTargets.get(caller.relative_path)!.get(owner)!.relative_path}\u0000${callee}`)?.[0]
            : undefined);
      }
      if (!target) {
        target = byFileAndName.get(`${caller.relative_path}\u0000${baseName}`)?.[0]
          ?? fileImports.get(baseName)
          ?? (() => {
            const dir = caller.relative_path.includes("/") ? caller.relative_path.slice(0, caller.relative_path.lastIndexOf("/")) : "";
            const local = byDirAndName.get(`${dir}\u0000${baseName}`) ?? [];
            return local.length === 1 ? local[0] : undefined;
          })()
          ?? (() => {
            const matches = (byName.get(baseName) ?? []).filter((node) => node.language === caller.language && node.component_type !== "method");
            return matches.length === 1 ? matches[0] : undefined;
          })();
      }
      if (!target && noise.has(baseName)) continue;
      if (!target || target.id === caller.id) continue;
      const key = `${caller.id}\u0000${target.id}`;
      if (resolvedEdges.has(key)) continue;
      resolvedEdges.add(key);
      relationships.push({ caller: caller.id, callee: target.id, call_line: raw.call_line ?? null, is_resolved: true });
    }
  }
  for (const extra of [...goResolution.relationships, ...leanResolution.relationships]) {
    if (!byId.has(extra.caller) || !byId.has(extra.callee)) continue;
    const key = `${extra.caller}\u0000${extra.callee}`;
    if (resolvedEdges.has(key)) continue;
    resolvedEdges.add(key);
    relationships.push(extra);
  }
  for (const relationship of relationships) {
    if (!relationship.is_resolved) continue;
    const caller = byId.get(relationship.caller);
    if (caller && byId.has(relationship.callee) && relationship.callee !== caller.id) {
      if (!caller.depends_on.includes(relationship.callee)) caller.depends_on.push(relationship.callee);
    }
  }
  for (const node of allNodes) node.depends_on.sort();
  return { nodes: allNodes, relationships, analyzed };
}

export function computeValidLeafTypes(components: Record<string, WikiNode>): Set<string> {
  const values = Object.values(components);
  const oop = values.filter((node) => ["class", "interface", "struct"].includes(node.component_type)).length;
  const funcs = values.filter((node) => node.component_type === "function").length;
  const valid = new Set(["class", "interface", "struct", "artifact"]);
  const includeFunctions = oop === 0 || (oop < 20 && funcs > oop) || (funcs > 0 && oop / (oop + funcs) < 0.2);
  if (includeFunctions) valid.add("function");
  return valid;
}

export function filterLeafNodes(
  leafNodes: readonly unknown[],
  components: Readonly<Record<string, WikiNode>>,
  validTypes?: ReadonlySet<string>,
): string[] {
  const valid = validTypes ?? computeValidLeafTypes(components);
  const result: string[] = [];
  for (const raw of leafNodes) {
    if (typeof raw !== "string" || !Object.hasOwn(components, raw)) continue;
    if (valid.has(components[raw]!.component_type)) result.push(raw);
  }
  return result;
}

export function analyzeLanguagesAlias(): string[] {
  return [...SUPPORTED_LANGUAGES];
}
