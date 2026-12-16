import type { CallRelationship, WikiNode, WikiSourceFile } from "../types.js";
import { dedupeRelationships, isKeyword, linesOf, makeNode, splitTopLevel, tokenize } from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const ZIG_BUILTINS = new Set([
  "i8","i16","i32","i64","i128","isize","u8","u16","u32","u64","u128","usize","f16","f32","f64","f80","f128",
  "bool","void","type","anytype","anyerror","noreturn","comptime_int","comptime_float","undefined","null",
  "true","false","anyopaque","Self","std","builtin","root","c","void","u1","i0","usize","isize",
]);

const ZIG_NOISE_METHODS = new Set([
  "print","debug","assert","len","format","alloc","free","append","pop","deinit","init","writer","read","write",
  "eql","hash","count","items","clone","copy","clear","sort","add","sub","mul","div","mod","formatInt","parseInt",
]);

function isSkippedZigFile(relativePath: string): boolean {
  const parts = relativePath.replaceAll("\\", "/").split("/");
  return parts.includes(".zig-cache") || parts.includes("zig-cache") || parts.includes("zig-out");
}
export { isSkippedZigFile as isSkippedZigFileCheck };

function stripLineComment(line: string): string {
  if (line === undefined) return "";
  let quote = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "/" && line[i + 1] === "/") return line.slice(0, i);
  }
  return line;
}

function braceEndZig(lines: readonly string[], startLine: number): number {
  let depth = 0;
  let seen = false;
  for (let line = startLine; line <= lines.length; line += 1) {
    const clean = stripLineComment(lines[line - 1] ?? "");
    for (const ch of clean) {
      if (ch === "{") { depth += 1; seen = true; }
      else if (ch === "}") depth -= 1;
    }
    if (seen && depth <= 0) return line;
  }
  return startLine;
}

function zigDoc(lines: readonly string[], startLine: number): string {
  const collected: string[] = [];
  let cursor = startLine - 2;
  while (cursor >= 0) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed === "") { if (collected.length === 0) { cursor -= 1; continue; } break; }
    if (!trimmed.startsWith("///")) break;
    collected.unshift(trimmed.replace(/^\/\/\/\s?/, ""));
    cursor -= 1;
  }
  return collected.join("\n");
}

function zigParamNames(paramsRaw: string): string[] {
  const names: string[] = [];
  for (const part of splitTopLevel(paramsRaw)) {
    let text = part.trim();
    if (text === "") continue;
    text = text.replace(/^(?:comptime|noalias)\s+/, "");
    const colon = text.indexOf(":");
    let name = colon >= 0 ? text.slice(0, colon) : text;
    name = name.replace(/^[A-Za-z_]\w*\s*:\s*t/, "t");
    // Zig may have multiple anonymous params; keep identifiers.
    if (colon >= 0) names.push(name.trim().split(/\s+/).pop() ?? name.trim());
    else if (/^[A-Za-z_]\w*$/.test(text)) names.push(text);
  }
  return names;
}

function zigParamTypes(paramsRaw: string): Array<{ name: string; type: string }> {
  const result: Array<{ name: string; type: string }> = [];
  for (const part of splitTopLevel(paramsRaw)) {
    const text = part.trim().replace(/^(?:comptime|noalias)\s+/, "");
    const colon = text.indexOf(":");
    if (colon < 0) continue;
    const name = text.slice(0, colon).trim();
    const type = text.slice(colon + 1).trim();
    if (name && type) result.push({ name, type });
  }
  return result;
}

function normalizeZigPath(fromFile: string, uri: string): string | null {
  if (uri.startsWith(".") === false && !uri.includes("/") && !uri.endsWith(".zig")) return null;
  const baseParts = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")).split("/") : [];
  const parts = [...baseParts];
  for (const part of uri.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

interface ZigImportAlias {
  importPath: string | null;
  member?: string | undefined;
  chain?: { alias: string; member: string } | undefined;
  external?: boolean;
}

function parseZigAliases(relativePath: string, text: string): Map<string, ZigImportAlias> {
  const aliases = new Map<string, ZigImportAlias>();
  const lines = linesOf(text);
  for (let index = 0; index < lines.length; index += 1) {
    const clean = stripLineComment(lines[index]!);
    const match = /^(?:pub\s+)?const\s+([A-Za-z_]\w*)\s*=\s*(.+?);\s*$/.exec(clean.trim());
    if (!match) continue;
    const name = match[1]!;
    const rhs = match[2]!.trim();
    const importMatch = /^@import\(\s*"([^"]+)"\s*\)(?:\s*\.\s*([A-Za-z_]\w*))?$/.exec(rhs);
    if (importMatch) {
      const uri = importMatch[1]!;
      const importPath = uri === "std" || uri === "builtin" || !uri.endsWith(".zig")
        ? (uri.includes("/") || uri.endsWith(".zig") ? normalizeZigPath(relativePath, uri) : null)
        : normalizeZigPath(relativePath, uri);
      aliases.set(name, { importPath, ...(importMatch[2] ? { member: importMatch[2] } : {}), ...(importPath === null ? { external: true } : {}) });
      continue;
    }
    const chainMatch = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(rhs);
    if (chainMatch) aliases.set(name, { importPath: null, chain: { alias: chainMatch[1]!, member: chainMatch[2]! } });
  }
  return aliases;
}

interface ZigFileResult extends AnalyzedFile {
  zigInfo?: {
    aliases: Map<string, ZigImportAlias>;
    types: Map<string, WikiNode>;
    funcs: Map<string, WikiNode>;
    funcReturns: Map<string, string>;
    rawRels: Array<{ caller: string; callee: string; line: number; kind: "call" | "type" }>;
  };
}

export function analyzeZigFile(relativePath: string, text: string, projectFiles?: readonly WikiSourceFile[]): ZigFileResult {
  if (isSkippedZigFile(relativePath) || text.trim() === "") {
    return { relative_path: relativePath, language: "zig", nodes: [], relationships: [], imports: [] };
  }
  const lines = linesOf(text);
  const nodes: WikiNode[] = [];
  const types = new Map<string, WikiNode>();
  const funcs = new Map<string, WikiNode>();
  const funcReturns = new Map<string, string>();
  const rawRels: Array<{ caller: string; callee: string; line: number; kind: "call" | "type" }> = [];
  const aliases = parseZigAliases(relativePath, text);
  const imports: WikiImport[] = [];
  for (const [name, alias] of aliases) if (alias.importPath) imports.push({ source: alias.importPath, local: name, line: 1 });

  const skippedLines = new Set<number>();
  // Mark test blocks.
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*test\s+(?:"[^"]*"|\w+)\s*\{/.test(lines[index]!)) {
      const end = braceEndZig(lines, index + 1);
      for (let k = index; k < end && k < lines.length; k += 1) skippedLines.add(k);
      index = end - 1;
    }
  }

  const addNode = (node: WikiNode): void => { nodes.push(node); };
  const parseContainer = (from: number, to: number, prefix: string, containerNode?: WikiNode): void => {
    let index = from;
    while (index <= to) {
      if (skippedLines.has(index)) { index += 1; continue; }
      const raw = lines[index];
      if (raw === undefined) break;
      const clean = stripLineComment(raw);
      const trimmed = clean.trim();
      if (trimmed === "" || trimmed.startsWith("//")) { index += 1; continue; }
      // Field declaration inside struct/union/enum
      if (containerNode && /^[A-Za-z_]\w*\s*:\s*[^=;]+?,?\s*$/.test(trimmed)) {
        const fieldMatch = /^([A-Za-z_]\w*)\s*:\s*(.+?),?\s*$/.exec(trimmed);
        if (fieldMatch) {
          const typeExpr = fieldMatch[2]!.trim();
          for (const ref of zigTypeRefs(typeExpr)) rawRels.push({ caller: containerNode.id, callee: ref, line: index + 1, kind: "type" });
          index += 1;
          continue;
        }
      }
      // const declarations
      const constMatch = /^(?:pub\s+)?const\s+([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(trimmed);
      if (constMatch) {
        const name = constMatch[1]!;
        const rhs = constMatch[2]!.trim();
        if (rhs.startsWith("@This") || rhs.startsWith("@import")) { index += 1; continue; }
        const kindMatch = /^(extern\s+|packed\s+)?(struct|enum|union(?:\s*\(\s*enum\s*\))?|opaque)\b/.exec(rhs);
        if (kindMatch) {
          const keyword = kindMatch[2]!;
          const fullName = prefix ? `${prefix}.${name}` : name;
          const isStruct = keyword === "struct";
          const isEnum = keyword === "enum";
          const isUnion = keyword.startsWith("union");
          const componentType = isStruct ? "struct" : "class";
          const nodeType = isStruct ? "struct" : isEnum ? "enum" : isUnion ? "union" : "struct";
          const endLine = rhs.includes("{") ? braceEndZig(lines, index + 1) : index + 1;
          const node = makeNode({
            relativePath,
            name: fullName,
            logicalName: fullName,
            componentType,
            nodeType,
            language: "zig",
            lines,
            startLine: index + 1,
            endLine,
            docstring: zigDoc(lines, index + 1),
            displayName: `${nodeType} ${fullName}`,
          });
          addNode(node);
          types.set(fullName, node);
          if (!prefix) types.set(name, types.get(name) ?? node);
          else types.set(name, types.get(name) ?? node);
          if (rhs.includes("{") && endLine > index + 1) {
            parseContainer(index + 1, Math.min(endLine - 2, lines.length - 1), fullName, node);
          } else if (rhs.includes("{") && endLine === index + 1) {
            const inlineBody = rhs.slice(rhs.indexOf("{") + 1, rhs.lastIndexOf("}"));
            parseZigInlineBody(inlineBody, fullName, node, index + 1);
          }
          index = endLine;
          continue;
        }
        index += 1;
        continue;
      }
      // fn declarations
      const fnMatch = /^(?:pub\s+)?(?:export\s+)?(?:inline\s+|noinline\s+)?(extern\s+)?fn\s+([A-Za-z_]\w*)\s*\(/.exec(trimmed);
      if (fnMatch) {
        const isExtern = fnMatch[1] !== undefined;
        const fnName = fnMatch[2]!;
        const openParen = trimmed.indexOf("(");
        let closeParen = -1;
        let depth = 0;
        let quote = "";
        for (let k = openParen; k < trimmed.length; k += 1) {
          const ch = trimmed[k]!;
          if (quote) { if (ch === "\\") { k += 1; continue; } if (ch === quote) quote = ""; continue; }
          if (ch === '"') { quote = ch; continue; }
          if (ch === "(") depth += 1;
          else if (ch === ")") { depth -= 1; if (depth === 0) { closeParen = k; break; } }
        }
        if (closeParen < 0) { index += 1; continue; }
        const paramsRaw = trimmed.slice(openParen + 1, closeParen);
        const after = trimmed.slice(closeParen + 1).trim();
        const braceIndex = after.indexOf("{");
        const hasBody = !isExtern && braceIndex >= 0;
        if (!hasBody) {
          // declaration prototype / extern: skip (even if same line?).
          const semi = Math.max(index, statementEndZig(lines, index + 1));
          index = semi + 1;
          continue;
        }
        const endLine = braceEndZig(lines, index + 1);
        const returnRaw = after.slice(0, braceIndex).trim();
        const bodyOpenIndex = clean.indexOf("{", clean.indexOf(")", clean.indexOf(fnName)));
        const fullName = prefix ? `${prefix}.${fnName}` : fnName;
        const isMethod = prefix !== "";
        // Generic container function: returns `type` and body returns struct.
        const bodyTextRaw = [lines[index]!.slice(bodyOpenIndex >= 0 ? bodyOpenIndex + 1 : 0), ...lines.slice(index + 1, endLine - 1), (lines[endLine - 1] ?? "").replace(/}\s*$/, "")].join("\n");
        if (!isMethod && returnRaw.replace(/^[!?]+/, "").trim() === "type" && /\breturn\s+(?:struct|union|enum)\b/.test(bodyTextRaw)) {
          const structKeywordMatch = /return\s+(struct|union(?:\s*\(\s*enum\s*\))?|enum)\b/.exec(bodyTextRaw);
          if (structKeywordMatch) {
            const keyword = structKeywordMatch[1]!;
            const isStruct = keyword.startsWith("struct");
            const isEnum = keyword.startsWith("enum");
            const nodeType = isStruct ? "struct" : isEnum ? "enum" : "union";
            const node = makeNode({
              relativePath, name: fullName, logicalName: fullName, componentType: isStruct ? "struct" : "class", nodeType,
              language: "zig", lines, startLine: index + 1, endLine, displayName: `generic ${nodeType} ${fullName}`,
              docstring: zigDoc(lines, index + 1),
            });
            addNode(node);
            types.set(fullName, node);
            // Find inner struct body open/close lines within function.
            const bodyLines = lines.slice(index, endLine);
            let innerStart = -1;
            for (let k = 0; k < bodyLines.length; k += 1) {
              if (/\breturn\s+(?:struct|union|enum)\b[^{]*\{/.test(bodyLines[k]!)) { innerStart = k; break; }
            }
            if (innerStart >= 0) {
              const innerLine = index + 1 + innerStart;
              const innerEnd = braceEndZig(lines, innerLine);
              parseContainer(innerLine, innerEnd - 2, fullName, node);
            }
          }
          index = endLine;
          continue;
        }
        const node = makeNode({
          relativePath,
          name: fullName,
          logicalName: fullName,
          componentType: isMethod ? "method" : "function",
          nodeType: isMethod ? "method" : "function",
          language: "zig",
          lines,
          startLine: index + 1,
          endLine,
          parameters: zigParamNames(paramsRaw),
          className: isMethod ? prefix : null,
          qualifiedName: fullName,
          displayName: `${isMethod ? "method" : "function"} ${fullName}`,
          docstring: zigDoc(lines, index + 1),
        });
        addNode(node);
        if (isMethod) funcs.set(fullName, node);
        else funcs.set(fullName, node);
        const cleanReturn = returnRaw.replace(/^[!?]+/, "").replace(/^error\{[^}]*\}!/, "").replace(/^.*!/, "").replace(/^\?/, "").trim();
        funcReturns.set(fullName, cleanReturn);
        // Parameter and return type edges
        const params = zigParamTypes(paramsRaw);
        for (const param of params) {
          for (const ref of zigTypeRefs(param.type)) rawRels.push({ caller: node.id, callee: ref, line: index + 1, kind: "type" });
        }
        for (const ref of zigTypeRefs(cleanReturn)) rawRels.push({ caller: node.id, callee: ref, line: index + 1, kind: "type" });
        // Body analysis
        const bodyText = buildZigBody(lines, index + 1, endLine, bodyOpenIndex);
        analyzeZigFunctionBody(node, prefix, params, bodyText, index + 1, types, funcs, funcReturns, rawRels, lines, skippedLines);
        index = endLine;
        continue;
      }
      // Other statements (const assignments etc.)
      index += 1;
    }
  };

  const parseZigInlineBody = (body: string, prefix: string, containerNode: WikiNode | undefined, lineNo: number): void => {
    if (!containerNode) return;
    for (const part of splitTopLevel(body)) {
      const arm = part.trim();
      if (arm === "") continue;
      // union/enum variant fields: `point: Point`
      const colon = arm.indexOf(":");
      if (colon > 0) {
        const typeExpr = arm.slice(colon + 1).trim();
        for (const ref of zigTypeRefs(typeExpr)) rawRels.push({ caller: containerNode.id, callee: ref, line: lineNo, kind: "type" });
      }
    }
    void prefix;
  };

  // Handle enum / union inline variants in const rhs before parseContainer: parseContainer handles fields with colon lines; one-line handled above.
  parseContainer(0, lines.length - 1, "", undefined);

  // Add inline enum/union variant types and composite literal field types via rawRels? For `pub const Shape = union(enum) { point: Point, none: void };` single-line, parseContainer branch `rhs.includes("{") && endLine===index+1` calls parseZigInlineBody with body fields -> Point edge; good. `Kind = enum { a, b };` variants without colon ignored.
  const result: ZigFileResult = {
    relative_path: relativePath,
    language: "zig",
    nodes,
    relationships: [],
    imports,
    zigInfo: { aliases, types, funcs, funcReturns, rawRels },
  };
  // Resolve local relationships now (cross-file alias resolution by resolver function later).
  result.relationships = resolveZigLocal(relativePath, nodes, rawRels, aliases, funcReturns, projectFiles);
  return result;
}

function statementEndZig(lines: readonly string[], startLine: number): number {
  for (let line = startLine; line <= lines.length; line += 1) {
    if (stripLineComment(lines[line - 1] ?? "").trimEnd().endsWith(";")) return line;
  }
  return startLine;
}

function zigTypeRefs(typeExpr: string): string[] {
  const result: string[] = [];
  let text = typeExpr.trim();
  if (text === "" || ZIG_BUILTINS.has(text)) return result;
  text = text.replace(/\b(?:anyerror|error)\{[^}]*\}!?/g, " ").replace(/!|\?|\*/g, " ");
  // Generic instantiations like List(u8): keep base type name but skip builtin arg types
  const callMatch = /^([A-Za-z_]\w*)\s*\((.*)\)$/.exec(text);
  if (callMatch) {
    const base = callMatch[1]!;
    if (!ZIG_BUILTINS.has(base) && !["[]", "?", "!"].includes(base)) result.push(base);
    // ignore arguments (type params like u8/T)
    return result;
  }
  for (const token of tokenize(text)) {
    if (token.kind !== "identifier") continue;
    if (ZIG_BUILTINS.has(token.text) || isKeyword(token.text)) continue;
    if (token.text === "var" || token.text === "const" || token.text === "fn") continue;
    if (/^[A-Z]$/.test(token.text)) continue;
    if (!result.includes(token.text)) result.push(token.text);
  }
  return result;
}

function buildZigBody(lines: readonly string[], startLine: number, endLine: number, openIndexOnFirst: number): string {
  const slice = lines.slice(startLine - 1, endLine);
  if (slice.length === 0) return "";
  const first = slice[0]!;
  const bracePos = openIndexOnFirst >= 0 ? openIndexOnFirst : first.indexOf("{");
  if (bracePos >= 0) slice[0] = `${first.slice(0, bracePos + 1).replace(/[^\t]/g, " ")}${first.slice(bracePos + 1)}`;
  const lastIndex = slice.length - 1;
  if (lastIndex > 0 && slice[lastIndex]!.trim().startsWith("}")) {
    const last = slice[lastIndex]!;
    slice[lastIndex] = " ".repeat(Math.max(0, last.indexOf("}")));
  }
  return slice.join("\n");
}

function analyzeZigFunctionBody(
  node: WikiNode,
  ownerPrefix: string,
  params: Array<{ name: string; type: string }>,
  bodyText: string,
  bodyStartLine: number,
  types: Map<string, WikiNode>,
  funcs: Map<string, WikiNode>,
  funcReturns: Map<string, string>,
  rawRels: Array<{ caller: string; callee: string; line: number; kind: "call" | "type" }>,
  _lines: readonly string[],
  skippedLines: ReadonlySet<number>,
): void {
  void skippedLines;
  const localTypes = new Map<string, string>();
  if (ownerPrefix) localTypes.set("self", ownerPrefix);
  for (const param of params) {
    if (!param.type) continue;
    const baseType = zigBaseType(param.type);
    if (baseType && !ZIG_BUILTINS.has(baseType) && baseType !== "type" && baseType !== "anytype") {
      localTypes.set(param.name, param.type.trim() === "*Self" ? ownerPrefix : baseType);
    }
  }
  const bodyNoStrings = bodyText.replace(/"(?:\\.|[^"\\])*"/g, (m) => " ".repeat(m.length));
  // Local declarations var/const name (: Type)? = expr
  for (const match of bodyNoStrings.matchAll(/(?:^|\n)\s*(?:var|const)\s+([A-Za-z_]\w*)\s*(?::\s*([^=\n;]+))?=\s*([^\n;]*)/g)) {
    const varName = match[1]!;
    const explicit = match[2]?.trim();
    const rhs = match[3]!.trim();
    const line = bodyStartLine + bodyNoStrings.slice(0, match.index ?? 0).split("\n").length - 1;
    if (explicit) {
      const base = zigBaseType(explicit);
      localTypes.set(varName, base);
      for (const ref of zigTypeRefs(explicit)) rawRels.push({ caller: node.id, callee: ref, line, kind: "type" });
    } else {
      const comp = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/.exec(rhs);
      if (comp) {
        const ownerFull = `${comp[1]!}.${comp[2]!}`;
        const ret = funcReturns.get(ownerFull);
        if (ret) localTypes.set(varName, zigBaseType(ret));
        else {
          const t = types.get(comp[1]!);
          if (t) {
            const methodKey = `${t.name}.${comp[2]!}`;
            const r = funcReturns.get(methodKey);
            if (r) localTypes.set(varName, zigBaseType(r));
          }
        }
      } else {
        const lit = /^([A-Za-z_]\w*)\s*\{/.exec(rhs);
        if (lit) {
          localTypes.set(varName, lit[1]!);
          rawRels.push({ caller: node.id, callee: lit[1]!, line, kind: "type" });
        } else {
          const call = /^([A-Za-z_]\w*)\s*\(/.exec(rhs);
          if (call) {
            const ret = funcReturns.get(call[1]!);
            if (ret) localTypes.set(varName, zigBaseType(ret));
          }
        }
      }
    }
  }
  // Also parameters like `next func() *Parser` not Zig; skip.
  // Calls and type refs via token scan.
  const tokens = tokenize(bodyNoStrings);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== "identifier") continue;
    const next = tokens[i + 1];
    const prev = tokens[i - 1];
    const line = bodyStartLine + token.line - 1;
    if (prev?.text === "." && tokens[i - 2]?.text === "n.") { /* not */ }
    // Skip @builtin calls and types
    if (prev?.text === "@") continue;
    // Member call chain
    if (next?.text === "(") {
      // Build chain backwards of identifiers separated by dots
      const parts: string[] = [token.text];
      let cursor = i - 1;
      while (cursor >= 1 && tokens[cursor]!.text === "." && tokens[cursor - 1]?.kind === "identifier") {
        parts.unshift(tokens[cursor - 1]!.text);
        cursor -= 2;
      }
      // Skip declarations/keywords/builtins
      if (token.text === "if" || token.text === "while" || token.text === "for" || token.text === "switch" || token.text === "catch") continue;
      if (prev?.text === "fn") continue;
      if (ZIG_BUILTINS.has(token.text)) continue;
      if (parts.length === 1) {
        // Bare call
        if (ZIG_BUILTINS.has(parts[0]!) || ["@import","@This","@intCast","@as","@sizeOf","@typeInfo"].includes(parts[0]!)) continue;
        const fnTarget = funcs.get(parts[0]!);
        if (fnTarget) {
          rawRels.push({ caller: node.id, callee: fnTarget.id, line, kind: "call" });
        } else if (!isKeyword(token.text)) {
          rawRels.push({ caller: node.id, callee: parts[0]!, line, kind: "call" });
        }
        continue;
      }
      const methodName = parts[parts.length - 1]!;
      const receiverParts = parts.slice(0, -1);
      if (receiverParts[0] === "std" || receiverParts[0] === "@import") continue;
      // Determine receiver type / import alias
      const first = receiverParts[0]!;
      const localType = localTypes.get(first);
      if (localType) {
        if (receiverParts.length === 1) {
          // local variable / self
          const ownerFull = localType;
          const methodKey = `${ownerFull}.${methodName}`;
          const target = funcs.get(methodKey);
          if (target) rawRels.push({ caller: node.id, callee: target.id, line, kind: "call" });
          else if (!ZIG_NOISE_METHODS.has(methodName)) rawRels.push({ caller: node.id, callee: `${localType}.${methodName}`, line, kind: "call" });
          continue;
        }
        // field chain maybe `self.items.push` not in sample; ignore
        continue;
      }
      // Container path `Point.Inner.run`: receiver parts join; try full container methods
      const containerPath = receiverParts.join(".");
      const pathTarget = funcs.get(`${containerPath}.${methodName}`);
      if (pathTarget) { rawRels.push({ caller: node.id, callee: pathTarget.id, line, kind: "call" }); continue; }
      const receiverTypeNode = types.get(containerPath);
      if (receiverTypeNode) {
        const tgt = funcs.get(`${receiverTypeNode.name}.${methodName}`);
        if (tgt) rawRels.push({ caller: node.id, callee: tgt.id, line, kind: "call" });
        else if (!ZIG_NOISE_METHODS.has(methodName)) rawRels.push({ caller: node.id, callee: methodName, line, kind: "call" });
        continue;
      }
      // Import alias / alias chain: handled in resolver using logical `receiverParts.join(".")+"."+methodName` raw callee
      // If receiver parts looks like alias chain or `util.Shade`, emit logical reference.
      if (first && !ZIG_BUILTINS.has(first) && receiverParts.length >= 1) {
        rawRels.push({ caller: node.id, callee: `${receiverParts.join(".")}.${methodName}`, line, kind: "call" });
        continue;
      }
      // Unknown receiver: emit bare method name unresolved unless noise
      if (!ZIG_NOISE_METHODS.has(methodName)) rawRels.push({ caller: node.id, callee: methodName, line, kind: "call" });
      continue;
    }
    // Composite literal `Type{` and type annotations are handled separately below.
  }
  // Composite literals / type refs in body: `Type{...}`, `Color.black()`, `var x: Type`
  for (const match of bodyNoStrings.matchAll(/\b([A-Za-z_]\w*)\s*\{/g)) {
    const name = match[1]!;
    if (ZIG_BUILTINS.has(name) || ["if","for","while","switch","fn","struct","union","enum","comptime","catch","test"].includes(name)) continue;
    const line = bodyStartLine + bodyNoStrings.slice(0, match.index ?? 0).split("\n").length - 1;
    // Skip if name is parameter/local var (we don't have local var brace literals except struct init tagged union `.{}`)
    if (localTypes.has(name)) continue;
    rawRels.push({ caller: node.id, callee: name, line, kind: "type" });
  }
  // Type annotation in local declarations explicit already queued; add `*` deref etc no.
}

function zigBaseType(typeExpr: string): string {
  let text = typeExpr.trim().replace(/^[!?*]+/, "").trim();
  if (text.startsWith("[]")) text = text.slice(2);
  if (text.startsWith("?")) text = text.slice(1);
  const call = /^([A-Za-z_]\w*)\s*\(/.exec(text);
  if (call) return call[1]!;
  const ident = /^([A-Za-z_]\w*)/.exec(text);
  return ident?.[1] ?? "";
}

function resolveZigLocal(
  relativePath: string,
  nodes: readonly WikiNode[],
  rawRels: ReadonlyArray<{ caller: string; callee: string; line: number; kind: "call" | "type" }>,
  aliases: ReadonlyMap<string, ZigImportAlias>,
  _funcReturns: ReadonlyMap<string, string>,
  projectFiles?: readonly WikiSourceFile[],
): CallRelationship[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const byName = new Map<string, WikiNode[]>();
  for (const node of nodes) {
    const list = byName.get(node.name) ?? [];
    list.push(node);
    byName.set(node.name, list);
  }
  const types = new Map<string, WikiNode>();
  for (const node of nodes) if (["struct", "class", "interface"].includes(node.component_type) && !["method","function"].includes(node.component_type)) types.set(node.name, node);
  const funcs = new Map<string, WikiNode>();
  for (const node of nodes) if (node.component_type === "function" || node.component_type === "method") funcs.set(node.name, node);
  const resolveLocalType = (ref: string): WikiNode | undefined => {
    if (types.has(ref)) return types.get(ref);
    const base = ref.split(".")[0]!;
    if (types.has(base)) return types.get(base);
    return undefined;
  };
  // Build import path resolution across project files when available.
  const fileSet = new Set((projectFiles ?? []).map((file) => file.relative_path));
  const aliasMap = new Map<string, ZigImportAlias>(aliases);
  const sourceByPath = new Map<string, string>();
  for (const file of projectFiles ?? []) sourceByPath.set(file.relative_path, file.content);
  const aliasCache = new Map<string, Map<string, ZigImportAlias>>();
  const aliasesFor = (file: string): Map<string, ZigImportAlias> => {
    let cached = aliasCache.get(file);
    if (!cached) {
      const content = sourceByPath.get(file);
      cached = content !== undefined ? parseZigAliases(file, content) : new Map();
      aliasCache.set(file, cached);
    }
    return cached;
  };
  const resolveSymbolAcross = (file: string, symbol: string, visited = new Set<string>()): { file?: string | undefined; member?: string | undefined } | null => {
    const key = `${file}::${symbol}`;
    if (visited.has(key)) return null;
    visited.add(key);
    const alias = aliasesFor(file).get(symbol);
    if (!alias) return { file, member: symbol };
    if (alias.importPath) {
      const targetFile = alias.importPath;
      if (alias.member) {
        if (alias.member.includes(".")) {
          const [head, ...rest] = alias.member.split(".");
          const resolved = resolveSymbolAcross(targetFile, head!, visited);
          if (!resolved?.file) return { file: targetFile, member: alias.member };
          return { file: resolved.file, member: [resolved.member ?? head, ...rest].join(".") };
        }
        const resolved = resolveSymbolAcross(targetFile, alias.member, visited);
        if (resolved) return resolved;
      }
      return { file: targetFile, member: undefined };
    }
    if (alias.chain) {
      const parent = resolveSymbolAcross(file, alias.chain.alias, visited);
      if (!parent?.file) return null;
      if (!parent.member) return resolveSymbolAcross(parent.file, alias.chain.member, visited);
      // nested member on resolved symbol
      return { file: parent.file, member: `${parent.member}.${alias.chain.member}` };
    }
    return null;
  };
  const resolveAliasToTarget = (aliasName: string, visited = new Set<string>()): { file?: string | undefined; member?: string | undefined } | null => {
    if (visited.has(aliasName)) return null;
    visited.add(aliasName);
    const alias = aliasMap.get(aliasName);
    if (!alias) return null;
    if (alias.importPath) {
      const targetFile = alias.importPath;
      if (!alias.member) return { file: targetFile, member: undefined };
      if (fileSet.has(targetFile)) {
        const resolved = resolveSymbolAcross(targetFile, alias.member, new Set());
        if (resolved) return resolved;
      }
      return { file: targetFile, member: alias.member };
    }
    if (alias.chain) {
      const parent = resolveAliasToTarget(alias.chain.alias, visited);
      if (!parent?.file) return null;
      if (parent.member) return { file: parent.file, member: `${parent.member}.${alias.chain.member}` };
      return resolveSymbolAcross(parent.file, alias.chain.member, new Set());
    }
    return null;
  };
  const relationships: CallRelationship[] = [];
  for (const raw of rawRels) {
    if (raw.callee.includes("::")) {
      const targetId = raw.callee;
      if (targetId.startsWith(`${relativePath}::`)) {
        relationships.push({ caller: raw.caller, callee: targetId, call_line: raw.line, is_resolved: true });
      } else {
        relationships.push({ caller: raw.caller, callee: targetId, call_line: raw.line, is_resolved: false });
      }
      continue;
    }
    if (raw.kind === "call") {
      const callee = raw.callee;
      // Local exact full name `Point.Inner.run` or `List.push`
      const localTarget = funcs.get(callee);
      if (localTarget) { relationships.push({ caller: raw.caller, callee: localTarget.id, call_line: raw.line, is_resolved: true }); continue; }
      if (callee.includes(".")) {
        const parts = callee.split(".");
        const first = parts[0]!;
        const method = parts[parts.length - 1]!;
        // Try path as type/method local
        const prefixType = parts.slice(0, -1).join(".");
        if (types.has(prefixType)) {
          const tgt = funcs.get(`${prefixType}.${method}`);
          if (tgt) { relationships.push({ caller: raw.caller, callee: tgt.id, call_line: raw.line, is_resolved: true }); continue; }
        }
        // Alias import chain: `util.sum`, `util.Shade.dim`, `Color.black`
        const aliasTarget = resolveAliasToTarget(first);
        if (aliasTarget?.file) {
          let memberName = aliasTarget.member ? `${aliasTarget.member}.${parts.slice(1).join(".")}` : parts.slice(1).join(".");
          // If alias member is type e.g. Color, target method Color.black -> file palette/color.zig
          const targetId = `${aliasTarget.file}::${memberName}`;
          // Mark cross-file calls unresolved per upstream analyzer; local same-file alias? still false if file differs.
          relationships.push({ caller: raw.caller, callee: targetId, call_line: raw.line, is_resolved: aliasTarget.file === relativePath });
          continue;
        }
        // Local method fallback by bare method name? e.g. self.validate handled owner; localTarget failed if wrong owner; try single matching
        // If alias is external/unknown import: drop call entirely.
        const aliasInfo = aliasMap.get(first);
        if (aliasInfo) continue;
        if (ZIG_BUILTINS.has(first)) continue;
        // Unknown receiver path: bare method name unresolved
        if (!ZIG_NOISE_METHODS.has(method)) relationships.push({ caller: raw.caller, callee: method, call_line: raw.line, is_resolved: false });
      } else {
        // Bare callee: local function or unresolved bare name
        if (funcs.has(callee)) {
          relationships.push({ caller: raw.caller, callee: funcs.get(callee)!.id, call_line: raw.line, is_resolved: true });
        } else if (!ZIG_BUILTINS.has(callee) && !ZIG_NOISE_METHODS.has(callee)) {
          relationships.push({ caller: raw.caller, callee, call_line: raw.line, is_resolved: false });
        }
      }
    } else {
      // Type edge
      let callee = raw.callee;
      let isResolved = false;
      const localTarget = resolveLocalType(callee);
      if (localTarget) { callee = localTarget.id; isResolved = true; }
      else if (callee.includes(".")) {
        const parts = callee.split(".");
        const aliasTarget = resolveAliasToTarget(parts[0]!);
        if (aliasTarget?.file) {
          const memberName = aliasTarget.member ? `${aliasTarget.member}.${parts.slice(1).join(".")}` : parts.slice(1).join(".");
          callee = `${aliasTarget.file}::${memberName}`;
          isResolved = aliasTarget.file === relativePath;
        } else {
          const localPath = types.get(callee);
          if (localPath) { callee = localPath.id; isResolved = true; }
          else {
            const aliasInfo = aliasMap.get(parts[0]!);
            if (aliasInfo && aliasInfo.external) continue;
          }
        }
      } else {
        const aliasTarget = resolveAliasToTarget(callee);
        if (aliasTarget?.file) {
          callee = `${aliasTarget.file}::${aliasTarget.member ?? callee}`;
          isResolved = aliasTarget.file === relativePath;
        } else if (aliasMap.get(callee)?.external) continue;
      }
      if (byName.has(callee) && callee === relativePath) void byName;
      if (!ZIG_BUILTINS.has(callee)) relationships.push({ caller: raw.caller, callee, call_line: raw.line, is_resolved: isResolved });
    }
  }
  void relativePath; void nodeById; void projectFiles;
  return dedupeRelationships(relationships);
}
