import type { CallRelationship, WikiNode, WikiSourceFile } from "../types.js";
import {
  dedupeRelationships,
  extractCallSites,
  linesOf,
  makeNode,
  matchBrace,
  tokenize,
  type WikiToken,
} from "./common.js";
import { analyzeJavaScriptFile, parseJsImports } from "./js.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const MEMBER_GROUPS = new Set(["methods", "computed", "watch"]);
const LIFECYCLE_HOOKS = new Set([
  "setup", "beforeCreate", "created", "beforeMount", "mounted", "beforeUpdate", "updated",
  "beforeUnmount", "unmounted", "beforeDestroy", "destroyed", "activated", "deactivated",
  "errorCaptured", "beforeRouteEnter", "beforeRouteUpdate", "beforeRouteLeave", "asyncData",
  "fetch", "serverPrefetch",
]);
const BUILTIN_TAGS = new Set([
  "component", "slot", "template", "transition", "transition-group", "keep-alive", "teleport",
  "suspense", "router-link", "router-view", "client-only", "nuxt-link", "nuxt",
]);
const SCRIPT_EXTS = [".vue", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
const JS_KEYWORDS = new Set([
  "true", "false", "null", "undefined", "this", "in", "of", "new", "typeof", "instanceof",
  "void", "return", "if", "else",
]);
const IDENTIFIER_RE = /(?<![\w$.])([A-Za-z_$][\w$]*)/g;

export function pascalCase(name: string): string {
  return name
    .split(/[-_.\s]+/)
    .filter((part) => part !== "")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");
}

export function vueComponentName(relativePath: string): string {
  const normalized = relativePath.replaceAll("\\", "/");
  const pieces = normalized.split("/");
  const file = pieces[pieces.length - 1] ?? "";
  const stem = file.replace(/\.vue$/i, "");
  if (stem.toLowerCase() === "index" && pieces.length > 1) {
    const parent = pieces[pieces.length - 2] ?? "";
    return pascalCase(parent) || parent;
  }
  return pascalCase(stem) || stem;
}

function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

function normalizePath(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

interface ScriptBlock {
  content: string;
  contentStart: number;
  line: number;
  language: "javascript" | "typescript";
}

function extractScriptBlocks(text: string): ScriptBlock[] {
  const blocks: ScriptBlock[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const attrs = match[1] ?? "";
    const content = match[2] ?? "";
    const openEnd = match.index + match[0].indexOf(">") + 1;
    const lang = /\blang\s*=\s*["']?(\w+)/i.exec(attrs)?.[1]?.toLowerCase();
    const language = lang === "ts" || lang === "tsx" || lang === "typescript" ? "typescript" : "javascript";
    blocks.push({ content, contentStart: openEnd, line: lineAtOffset(text, openEnd), language });
  }
  return blocks;
}

interface TemplateRange {
  innerStart: number;
  innerEnd: number;
}

function extractTemplateRange(text: string): TemplateRange | null {
  const openRe = /<template\b[^>]*>/i;
  const open = openRe.exec(text);
  if (!open) return null;
  const innerStart = open.index + open[0].length;
  let depth = 1;
  const tagRe = /<(\/?)template\b[^>]*>/gi;
  tagRe.lastIndex = innerStart;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(text)) !== null) {
    // Ignore tags inside comments.
    const commentStart = text.lastIndexOf("<!--", match.index);
    const commentEnd = text.lastIndexOf("-->", match.index);
    if (commentStart > commentEnd) continue;
    if (match[1] === "/") {
      depth -= 1;
      if (depth === 0) return { innerStart, innerEnd: match.index };
    } else if (!match[0].endsWith("/>")) {
      depth += 1;
    }
  }
  return { innerStart, innerEnd: text.length };
}

interface VueObjectEntry {
  key: string;
  keyIndex: number;
  endIndex: number;
  isFunction: boolean;
  isObject: boolean;
  objectOpen: number;
  objectClose: number;
  bodyOpen: number;
  bodyClose: number;
  startLine: number;
  endLine: number;
}

function skipObjectValue(tokens: readonly WikiToken[], start: number, limit: number): number {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = start; i < limit; i += 1) {
    const text = tokens[i]!.text;
    if (text === "(") paren += 1;
    else if (text === ")") paren -= 1;
    else if (text === "[") bracket += 1;
    else if (text === "]") bracket -= 1;
    else if (text === "{") brace += 1;
    else if (text === "}") {
      if (brace === 0) return i;
      brace -= 1;
    } else if (text === "," && paren === 0 && bracket === 0 && brace === 0) {
      return i;
    }
    if (paren < 0) return i;
  }
  return limit;
}

function parseVueObjectEntries(
  tokens: readonly WikiToken[],
  open: number,
  close: number,
  contentStart: number,
  fullText: string,
): VueObjectEntry[] {
  const entries: VueObjectEntry[] = [];
  const absLine = (token: WikiToken): number => lineAtOffset(fullText, contentStart + token.start);
  let i = open + 1;
  while (i < close) {
    while (i < close && (tokens[i]!.text === "," || tokens[i]!.text === ";")) i += 1;
    if (i >= close) break;
    if (tokens[i]!.text === "...") {
      i = skipObjectValue(tokens, i + 1, close);
      continue;
    }
    const keyToken = tokens[i]!;
    let key = keyToken.text;
    let keyIndex = i;
    if (keyToken.kind === "string") key = keyToken.text.slice(1, -1);
    if (keyToken.text === "[") {
      // Computed key: skip to the end of the property.
      const keyClose = matchBrace(tokens, i);
      i = skipObjectValue(tokens, keyClose + 1, close);
      continue;
    }
    i += 1;
    if (tokens[i]?.text === "?") i += 1;
    if (i >= close || tokens[i]?.text === "," || tokens[i]?.text === "}") {
      entries.push({
        key,
        keyIndex,
        endIndex: keyIndex,
        isFunction: false,
        isObject: false,
        objectOpen: -1,
        objectClose: -1,
        bodyOpen: -1,
        bodyClose: -1,
        startLine: absLine(keyToken),
        endLine: absLine(keyToken),
      });
      if (tokens[i]?.text === ",") i += 1;
      continue;
    }
    if (tokens[i]!.text === "(") {
      const closeParen = matchBrace(tokens, i);
      let bodyOpen = closeParen + 1;
      if (tokens[bodyOpen]?.text === ":") {
        while (bodyOpen < close && tokens[bodyOpen]!.text !== "{" && tokens[bodyOpen]!.text !== ",") bodyOpen += 1;
      }
      if (tokens[bodyOpen]?.text === "{") {
        const bodyClose = matchBrace(tokens, bodyOpen);
        entries.push({
          key,
          keyIndex,
          endIndex: bodyClose,
          isFunction: true,
          isObject: false,
          objectOpen: -1,
          objectClose: -1,
          bodyOpen,
          bodyClose,
          startLine: absLine(keyToken),
          endLine: absLine(tokens[bodyClose]!),
        });
        i = bodyClose + 1;
        continue;
      }
      i = skipObjectValue(tokens, i, close);
      continue;
    }
    if (tokens[i]!.text === ":") {
      i += 1;
      const valueStart = i;
      if (tokens[valueStart]?.text === "{") {
        const bodyClose = matchBrace(tokens, valueStart);
        entries.push({
          key,
          keyIndex,
          endIndex: bodyClose,
          isFunction: false,
          isObject: true,
          objectOpen: valueStart,
          objectClose: bodyClose,
          bodyOpen: -1,
          bodyClose: -1,
          startLine: absLine(keyToken),
          endLine: absLine(tokens[bodyClose]!),
        });
        i = bodyClose + 1;
        continue;
      }
      let cursor = valueStart;
      if (tokens[cursor]?.text === "async") cursor += 1;
      let isFunction = false;
      let bodyOpen = -1;
      if (tokens[cursor]?.text === "function") {
        isFunction = true;
        cursor += 1;
        if (tokens[cursor]?.text === "*") cursor += 1;
        if (tokens[cursor]?.kind === "identifier") cursor += 1;
        if (tokens[cursor]?.text === "(") {
          cursor = matchBrace(tokens, cursor) + 1;
          if (tokens[cursor]?.text === ":") {
            while (cursor < close && tokens[cursor]!.text !== "{" && tokens[cursor]!.text !== ",") cursor += 1;
          }
          if (tokens[cursor]?.text === "{") bodyOpen = cursor;
        }
      } else {
        let scan = cursor;
        if (tokens[scan]?.text === "(") scan = matchBrace(tokens, scan) + 1;
        else if (tokens[scan]?.kind === "identifier") scan += 1;
        if (tokens[scan]?.text === ":") {
          while (scan < close && tokens[scan]!.text !== "=>" && tokens[scan]!.text !== ",") scan += 1;
        }
        if (tokens[scan]?.text === "=>") {
          isFunction = true;
          const after = scan + 1;
          if (tokens[after]?.text === "{") bodyOpen = after;
        }
      }
      if (isFunction && bodyOpen >= 0) {
        const bodyClose = matchBrace(tokens, bodyOpen);
        entries.push({
          key,
          keyIndex,
          endIndex: bodyClose,
          isFunction: true,
          isObject: false,
          objectOpen: -1,
          objectClose: -1,
          bodyOpen,
          bodyClose,
          startLine: absLine(keyToken),
          endLine: absLine(tokens[bodyClose]!),
        });
        i = bodyClose + 1;
        continue;
      }
      if (isFunction && bodyOpen < 0) {
        // Expression-bodied arrow function: runs to the property separator.
        const end = skipObjectValue(tokens, valueStart, close);
        entries.push({
          key,
          keyIndex,
          endIndex: Math.max(valueStart, end - 1),
          isFunction: true,
          isObject: false,
          objectOpen: -1,
          objectClose: -1,
          bodyOpen: -1,
          bodyClose: -1,
          startLine: absLine(keyToken),
          endLine: absLine(tokens[Math.max(valueStart, end - 1)]!),
        });
        i = end;
        continue;
      }
      i = skipObjectValue(tokens, valueStart, close);
      continue;
    }
    // Shorthand property or literal entry.
    entries.push({
      key,
      keyIndex,
      endIndex: i,
      isFunction: false,
      isObject: false,
      objectOpen: -1,
      objectClose: -1,
      bodyOpen: -1,
      bodyClose: -1,
      startLine: absLine(keyToken),
      endLine: absLine(keyToken),
    });
    if (tokens[i]?.text === ",") i += 1;
  }
  return entries;
}

function findOptionsObject(
  tokens: readonly WikiToken[],
  closeLimit: number,
): { open: number; close: number } | null {
  for (let i = 0; i < closeLimit; i += 1) {
    if (tokens[i]!.text !== "export" || tokens[i + 1]?.text !== "default") continue;
    let j = i + 2;
    if (tokens[j]?.text === "{") {
      return { open: j, close: matchBrace(tokens, j) };
    }
    // export default defineComponent({...}) / Vue.extend({...})
    if (tokens[j]?.kind === "identifier") {
      const name = tokens[j]!.text;
      if (name === "defineComponent" || name === "defineNuxtComponent" || name === "extend") {
        j += 1;
        while (j < closeLimit && tokens[j]!.text !== "(") j += 1;
        if (tokens[j]?.text === "(") {
          let arg = j + 1;
          if (tokens[arg]?.text === "{") return { open: arg, close: matchBrace(tokens, arg) };
          while (arg < closeLimit && tokens[arg]!.text !== "{" && tokens[arg]!.text !== ")") arg += 1;
          if (tokens[arg]?.text === "{") return { open: arg, close: matchBrace(tokens, arg) };
        }
      }
    }
  }
  return null;
}

export function analyzeVueFile(
  relativePath: string,
  text: string,
  projectFiles: readonly WikiSourceFile[] = [],
): AnalyzedFile {
  const lines = linesOf(text);
  if (lines.length > 1 && lines[lines.length - 1] === "" && /\r?\n$/.test(text)) lines.pop();
  const componentName = vueComponentName(relativePath);
  const componentId = `${relativePath}::${componentName}`;
  const nodes: WikiNode[] = [];
  const relationships: CallRelationship[] = [];
  const nodeIds = new Set<string>();
  const imports: WikiImport[] = [];
  const importTargets = new Map<string, string>();
  const importLines = new Map<string, number>();
  const scriptNames = new Map<string, string>();
  const members = new Map<string, string>();
  const memberRawCalls: Array<{ caller: string; bodyStart: number; bodyEnd: number; resolvedCalls?: boolean }> = [];
  const rawScriptRelationships: CallRelationship[] = [];
  const fileSet = new Set(projectFiles.map((file) => file.relative_path));

  const addNode = (node: WikiNode): void => {
    if (nodeIds.has(node.id)) return;
    nodeIds.add(node.id);
    nodes.push(node);
  };
  const addRelationship = (caller: string, callee: string, line: number | null, resolved: boolean): void => {
    if (!callee || caller === callee) return;
    relationships.push({ caller, callee, call_line: line, is_resolved: resolved });
  };

  addNode(makeNode({
    relativePath,
    name: componentName,
    logicalName: componentName,
    componentType: "class",
    nodeType: "component",
    language: "vue",
    lines,
    startLine: 1,
    endLine: Math.max(lines.length, 1),
    qualifiedName: componentName,
    displayName: `Vue component ${componentName}`,
  }));

  const resolveImportPath = (spec: string, fromFile: string): string | undefined => {
    let base: string;
    if (spec.startsWith("@/")) {
      base = normalizePath(`src/${spec.slice(2)}`) ?? "";
    } else if (spec.startsWith(".")) {
      const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
      base = normalizePath(`${dir}/${spec}`) ?? "";
    } else {
      return undefined;
    }
    if (base === "" || base.startsWith("..")) return undefined;
    const candidates: string[] = [];
    if (SCRIPT_EXTS.some((ext) => base.endsWith(ext))) candidates.push(base);
    for (const ext of SCRIPT_EXTS) candidates.push(`${base}${ext}`);
    for (const ext of SCRIPT_EXTS) candidates.push(`${base}/index${ext}`);
    if (fileSet.size > 0) {
      for (const candidate of candidates) if (fileSet.has(candidate)) return candidate;
      return undefined;
    }
    // Without a repository listing, prefer the extension encoded in the specifier.
    if (SCRIPT_EXTS.some((ext) => base.endsWith(ext))) return base;
    return candidates[0];
  };

  const scriptBlocks = extractScriptBlocks(text);
  for (const block of scriptBlocks) {
    const analyzed = analyzeJavaScriptFile(relativePath, block.content, block.language);
    const lineOffset = block.line - 1;
    for (const node of analyzed.nodes) {
      const adjusted: WikiNode = {
        ...node,
        start_line: node.start_line + lineOffset,
        end_line: node.end_line + lineOffset,
        language: block.language,
      };
      if (adjusted.class_name) {
        const short = adjusted.name.split(".").pop() ?? adjusted.name;
        adjusted.class_name = componentName;
        adjusted.name = `${componentName}.${short}`;
        adjusted.qualified_name = adjusted.name;
        adjusted.id = `${relativePath}::${adjusted.name}`;
        adjusted.component_id = adjusted.id;
        adjusted.display_name = `method ${adjusted.name}`;
      }
      addNode(adjusted);
      scriptNames.set(adjusted.name.split(".").pop() ?? adjusted.name, adjusted.id);
    }
    for (const rel of analyzed.relationships) {
      rawScriptRelationships.push({
        ...rel,
        call_line: rel.call_line === null || rel.call_line === undefined ? null : rel.call_line + lineOffset,
      });
    }
    for (const imp of parseJsImports(block.content)) {
      const line = imp.line + lineOffset;
      const actualLine = line;
      imports.push({ ...imp, line: actualLine });
      const targetFile = resolveImportPath(imp.source, relativePath);
      if (targetFile === undefined) continue;
      const local = imp.local ?? imp.source;
      let targetId: string;
      if (targetFile.endsWith(".vue")) {
        targetId = `${targetFile}::${vueComponentName(targetFile)}`;
      } else if (imp.imported !== undefined) {
        targetId = `${targetFile}::${imp.imported}`;
      } else {
        targetId = `${targetFile}::${local}`;
      }
      importTargets.set(local, targetId);
      importLines.set(local, actualLine);
    }

    // Options API object in this script block.
    const tokens = tokenize(block.content).filter((token) => token.kind !== "newline");
    const optionsRange = findOptionsObject(tokens, tokens.length);
    if (!optionsRange) continue;
    const entries = parseVueObjectEntries(tokens, optionsRange.open, optionsRange.close, block.contentStart, text);
    const addMember = (entry: VueObjectEntry, memberName: string): void => {
      if (members.has(memberName)) return;
      const logical = `${componentName}.${memberName}`;
      const memberId = `${relativePath}::${logical}`;
      const node = makeNode({
        relativePath,
        name: logical,
        logicalName: logical,
        componentType: "method",
        nodeType: "method",
        language: "vue",
        lines,
        startLine: entry.startLine,
        endLine: entry.endLine,
        className: componentName,
        qualifiedName: logical,
        displayName: `method ${logical}`,
      });
      addNode(node);
      members.set(memberName, memberId);
      addRelationship(componentId, memberId, entry.startLine, true);
      if (entry.bodyOpen >= 0 && entry.bodyClose >= 0) {
        const bodyStart = block.contentStart + tokens[entry.bodyOpen]!.end;
        const bodyEnd = block.contentStart + tokens[entry.bodyClose]!.start;
        memberRawCalls.push({ caller: memberId, bodyStart, bodyEnd });
      } else {
        // Whole property source (covers expression-bodied arrows).
        const startOffset = block.contentStart + tokens[entry.keyIndex]!.start;
        const endOffset = block.contentStart + tokens[Math.min(entry.endIndex, tokens.length - 1)]!.end;
        memberRawCalls.push({ caller: memberId, bodyStart: startOffset, bodyEnd: endOffset });
      }
    };

    for (const entry of entries) {
      if (MEMBER_GROUPS.has(entry.key) && entry.isObject) {
        const nested = parseVueObjectEntries(tokens, entry.objectOpen, entry.objectClose, block.contentStart, text);
        for (const child of nested) {
          if (child.isFunction) addMember(child, child.key);
        }
      } else if (entry.key === "components" && entry.isObject) {
        const nested = parseVueObjectEntries(tokens, entry.objectOpen, entry.objectClose, block.contentStart, text);
        for (const child of nested) {
          if (!importTargets.has(child.key)) {
            importTargets.set(child.key, child.key);
            importLines.set(child.key, child.startLine);
          }
        }
      } else if (LIFECYCLE_HOOKS.has(entry.key) && entry.isFunction) {
        addMember(entry, entry.key);
      }
    }
  }

  // Component -> imported/registered symbols (upstream adds these for every resolved import).
  for (const [local, target] of importTargets) {
    addRelationship(componentId, target, importLines.get(local) ?? 1, target.includes(".vue::"));
  }

  const resolveName = (caller: string, rawCallee: string, line: number | null, context: "member" | "script" | "template"): void => {
    let callee = rawCallee;
    let forcedMember = false;
    const thisMatch = /^(?:this|self)\.(.+)$/.exec(callee);
    if (thisMatch) {
      const method = thisMatch[1]!;
      if (members.has(method)) {
        addRelationship(caller, members.get(method)!, line, true);
        return;
      }
      callee = method;
      forcedMember = true;
    }
    if (!forcedMember && members.has(callee)) {
      addRelationship(caller, members.get(callee)!, line, true);
      return;
    }
    if (scriptNames.has(callee)) {
      addRelationship(caller, scriptNames.get(callee)!, line, true);
      return;
    }
    if (importTargets.has(callee)) {
      const target = importTargets.get(callee)!;
      addRelationship(caller, target, line, target.includes(".vue::"));
      return;
    }
    if (callee.includes(".")) {
      const root = callee.slice(0, callee.indexOf("."));
      if (importTargets.has(root)) {
        // Namespace/object member call through an imported module.
        const target = `${importTargets.get(root)!}.${callee.slice(root.length + 1)}`;
        addRelationship(caller, target, line, false);
        return;
      }
    }
    if (context === "script") {
      // Keep unresolved script calls as bare names for the global resolver.
      addRelationship(caller, callee, line, false);
    }
  };

  for (const rel of rawScriptRelationships) {
    if (!nodeIds.has(rel.caller)) continue;
    resolveName(rel.caller, rel.callee, rel.call_line ?? null, "script");
  }

  for (const pending of memberRawCalls) {
    const slice = text.slice(pending.bodyStart, pending.bodyEnd);
    const offset = lineAtOffset(text, pending.bodyStart) - 1;
    for (const call of extractCallSites(slice, pending.caller, { startLineOffset: offset })) {
      resolveName(pending.caller, call.callee, call.call_line ?? null, "member");
    }
  }

  // Template expressions and component tags.
  const templateRange = extractTemplateRange(text);
  if (templateRange) {
    const inner = text.slice(templateRange.innerStart, templateRange.innerEnd);
    const baseOffset = templateRange.innerStart;
    const pascalImports = new Map<string, string>();
    for (const [local, target] of importTargets) pascalImports.set(pascalCase(local), target);

    const handleExpression = (expression: string, exprStart: number): void => {
      const line = lineAtOffset(text, exprStart);
      for (const match of expression.matchAll(IDENTIFIER_RE)) {
        const name = match[1]!;
        if (JS_KEYWORDS.has(name)) continue;
        resolveName(componentId, name, line, "template");
      }
    };

    let cursor = 0;
    while (cursor < inner.length) {
      const commentStart = inner.indexOf("<!--", cursor);
      const tagStart = inner.indexOf("<", cursor);
      const interpolationStart = inner.indexOf("{{", cursor);
      const candidates = [commentStart, tagStart, interpolationStart].filter((value) => value >= 0);
      if (candidates.length === 0) break;
      const next = Math.min(...candidates);
      if (next === commentStart) {
        const end = inner.indexOf("-->", commentStart + 4);
        cursor = end >= 0 ? end + 3 : inner.length;
        continue;
      }
      if (next === interpolationStart) {
        const end = inner.indexOf("}}", interpolationStart + 2);
        const expr = inner.slice(interpolationStart + 2, end >= 0 ? end : inner.length);
        handleExpression(expr, baseOffset + interpolationStart + 2);
        cursor = end >= 0 ? end + 2 : inner.length;
        continue;
      }
      // Tag scan respecting quotes.
      let tagEnd = tagStart + 1;
      let quote = "";
      for (; tagEnd < inner.length; tagEnd += 1) {
        const ch = inner[tagEnd]!;
        if (quote !== "") {
          if (ch === quote) quote = "";
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === ">") break;
      }
      const tagText = inner.slice(tagStart, Math.min(inner.length, tagEnd + 1));
      cursor = tagEnd + 1;
      if (tagText.startsWith("</") || tagText.startsWith("<!")) continue;
      const tagMatch = /^<\s*([A-Za-z][\w:.-]*)([\s\S]*?)\/?>$/.exec(tagText);
      if (!tagMatch) continue;
      const tagName = tagMatch[1]!;
      const attrs = tagMatch[2] ?? "";
      const line = lineAtOffset(text, baseOffset + tagStart);
      if (tagName && !BUILTIN_TAGS.has(tagName.toLowerCase()) && (tagName.includes("-") || /^[A-Z]/.test(tagName))) {
        const name = pascalCase(tagName);
        const target = pascalImports.get(name) ?? name;
        addRelationship(componentId, target, line, target.includes(".vue::"));
      }
      // Directive attribute values (`:prop`, `@event`, `v-*`).
      const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let attrMatch: RegExpExecArray | null;
      while ((attrMatch = attrRe.exec(attrs)) !== null) {
        const attrName = attrMatch[1]!;
        if (!(attrName.startsWith(":") || attrName.startsWith("@") || attrName.startsWith("v-") || attrName.startsWith("#"))) continue;
        const value = attrMatch[2] ?? attrMatch[3] ?? "";
        const valueOffset = baseOffset + tagStart + attrMatch.index + attrMatch[0].indexOf(value);
        // Skip `v-slot`/`v-for` alias declarations? Upstream scans identifiers; names not in maps are ignored.
        handleExpression(value, valueOffset);
      }
    }
  }

  return {
    relative_path: relativePath,
    language: "vue",
    nodes,
    relationships: dedupeRelationships(relationships),
    imports,
  };
}
