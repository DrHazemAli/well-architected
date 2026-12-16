import type { CallRelationship, WikiNode } from "../types.js";
import {
  dedupeRelationships,
  linesOf,
  makeNode,
  matchBrace,
  precedingDocstring,
  tokenize,
  type WikiToken,
} from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const PHP_MODIFIERS = new Set([
  "public", "private", "protected", "static", "abstract", "final", "readonly", "var",
]);
const PHP_SKIP_CALLS = new Set([
  "if", "elseif", "else", "for", "foreach", "while", "switch", "catch", "match", "isset", "unset",
  "empty", "array", "list", "echo", "print", "require", "require_once", "include", "include_once",
  "return", "throw", "new", "clone", "eval", "exit", "die", "function", "fn", "use", "namespace",
  "class", "interface", "trait", "enum", "extends", "implements", "instanceof", "yield", "await",
]);
const PHP_PRIMITIVES = new Set([
  "int", "float", "string", "bool", "array", "object", "callable", "iterable", "mixed", "void",
  "never", "null", "false", "true", "self", "static", "parent",
]);

function maskPhpSource(text: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "/" && text[i + 1] === "/") {
      let j = i;
      while (j < text.length && text[j] !== "\n") j += 1;
      for (let k = i; k < j; k += 1) out.push(" ");
      i = j;
      continue;
    }
    if (ch === "#" && text[i + 1] !== "[") {
      let j = i;
      while (j < text.length && text[j] !== "\n") j += 1;
      for (let k = i; k < j; k += 1) out.push(" ");
      i = j;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      let j = i + 2;
      while (j < text.length && !(text[j] === "*" && text[j + 1] === "/")) j += 1;
      j = Math.min(text.length, j + 2);
      for (let k = i; k < j; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === quote) { j += 1; break; }
        j += 1;
      }
      for (let k = i; k < j && k < text.length; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
      i = j;
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

interface PhpTypeInfo {
  name: string;
  nodeId: string;
  methods: Map<string, string>;
  fields: Map<string, string>;
  bases: string[];
  traits: string[];
  kind: string;
}

interface PhpCall {
  kind: "call" | "member" | "static" | "new";
  receiver?: string | undefined;
  name: string;
  line: number;
}

function parsePhpCalls(slice: string, lineOffset: number): PhpCall[] {
  const tokens = tokenize(slice).filter((token) => token.kind !== "newline");
  const calls: PhpCall[] = [];
  const readNameFrom = (index: number): { name: string; next: number } | null => {
    let i = index;
    let name = "";
    while (i < tokens.length) {
      const token = tokens[i]!;
      if (token.kind === "identifier") {
        name += token.text;
        i += 1;
        if (tokens[i]?.text === "\\" && tokens[i + 1]?.kind === "identifier") {
          name += "\\";
          i += 1;
          continue;
        }
        break;
      }
      if (token.text === "\\") { i += 1; continue; }
      break;
    }
    if (name === "") return null;
    return { name, next: i };
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    // `new ClassName(...)`
    if (token.text === "new") {
      const parsed = readNameFrom(i + 1);
      if (parsed && parsed.name !== "" && !PHP_SKIP_CALLS.has(parsed.name.toLowerCase())) {
        calls.push({ kind: "new", name: parsed.name.replaceAll("\\", "."), line: token.line + lineOffset });
        i = parsed.next - 1;
      }
      continue;
    }
    const isCallable = token.kind === "identifier" || token.text === "$";
    if (!isCallable) continue;
    if (token.kind === "identifier") {
      if (PHP_SKIP_CALLS.has(token.text.toLowerCase())) continue;
      const prev = tokens[i - 1];
      if (prev?.text === "function" || prev?.text === "fn") continue;
      // Method declaration `function foo(` (possibly with `&`).
      if (prev?.text === "&" && tokens[i - 2]?.text === "function") continue;
      // Skip class declarations and labels that happen to precede `:`/`{`.
      if (!(tokens[i + 1]?.text === "(" || tokens[i + 1]?.text === "::")) continue;
      if (tokens[i + 1]?.text === "(") {
        // Check member access `->` before the identifier.
        if (prev?.text === ">") {
          // `->` is tokenized as `-`, `>`; ensure it's `->`.
          const dash = tokens[i - 2];
          if (dash?.text === "-") {
            const beforeDash = tokens[i - 3];
            const receiver = beforeDash?.kind === "identifier" ? beforeDash.text : "";
            calls.push({ kind: "member", receiver, name: token.text, line: token.line + lineOffset });
            continue;
          }
        }
        // Scoped call `Class::method(` or `$var::method(` or `self::method(`.
        if (prev?.text === "::") {
          let receiver = "";
          const beforeScope = tokens[i - 2];
          if (beforeScope?.kind === "identifier") receiver = beforeScope.text;
          calls.push({ kind: "static", receiver, name: token.text, line: token.line + lineOffset });
          continue;
        }
        // Namespaced function `\Foo\bar(` or `Foo\bar(`.
        let name = token.text;
        if (tokens[i - 1]?.text === "\\") {
          let k = i;
          const parts: string[] = [];
          while (k >= 0) {
            if (tokens[k]?.kind === "identifier") { parts.unshift(tokens[k]!.text); k -= 1; if (tokens[k]?.text === "\\") { k -= 1; continue; } break; }
            break;
          }
          if (parts.length > 0) name = parts.join("\\");
        }
        // Avoid PHP open tag `<?php` weirdness and variable function names.
        if (token.text === "php" && tokens[i - 1]?.text === "?") continue;
        calls.push({ kind: "call", name: name.replaceAll("\\", "."), line: token.line + lineOffset });
      }
      continue;
    }
    // `$` variable: method `$x->foo(` handled on foo token; callable `$fn(` skipped.
    void isCallable;
  }
  // `$fn(...)` callable variables.
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]!.text !== "$") continue;
    const name = tokens[i + 1];
    if (!name || name.kind !== "identifier") continue;
    const after = tokens[i + 2];
    if (after?.text === "(") {
      // Already handled member/static? `$fn(` is a dynamic call; skip bare variable invocation.
    }
  }
  return calls;
}

function extractPhpParams(tokens: readonly WikiToken[], openParen: number, closeParen: number): {
  params: string[];
  promoted: Array<{ name: string; type: string }>;
} {
  const rawParts: WikiToken[][] = [];
  let current: WikiToken[] = [];
  let depth = 0;
  for (let i = openParen + 1; i < closeParen; i += 1) {
    const token = tokens[i]!;
    if (token.text === "(" || token.text === "[" || token.text === "{") depth += 1;
    else if (token.text === ")" || token.text === "]" || token.text === "}") depth = Math.max(0, depth - 1);
    if (token.text === "," && depth === 0) {
      if (current.length > 0) rawParts.push(current);
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length > 0) rawParts.push(current);
  const params: string[] = [];
  const promoted: Array<{ name: string; type: string }> = [];
  for (const parts of rawParts) {
    let end = parts.length;
    depth = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const t = parts[i]!.text;
      if (t === "(" || t === "[" || t === "{") depth += 1;
      else if (t === ")" || t === "]" || t === "}") depth = Math.max(0, depth - 1);
      if (t === "=" && depth === 0) { end = i; break; }
    }
    const slice = parts.slice(0, end);
    const varIndex = slice.findIndex((tok) => tok.kind === "identifier" && tok.text.startsWith("$"));
    if (varIndex < 0) continue;
    const varName = slice[varIndex]!.text;
    // Type is the identifier before the variable, skipping modifiers/nullable.
    let typeName = "";
    for (let k = varIndex - 1; k >= 0; k -= 1) {
      const token = slice[k]!;
      if (token.kind === "identifier" && !PHP_MODIFIERS.has(token.text.toLowerCase()) && !PHP_PRIMITIVES.has(token.text.toLowerCase())) {
        typeName = token.text;
        break;
      }
      if (token.text === "\\" || token.text === "?" || token.text === "&" || token.text === ".") continue;
      if (token.kind === "identifier") break;
    }
    const display = typeName ? `${typeName} ${varName}` : varName;
    params.push(display);
    if (slice.some((tok) => ["public", "private", "protected", "readonly"].includes(tok.text.toLowerCase())) && typeName) {
      promoted.push({ name: varName, type: typeName });
    }
  }
  return { params, promoted };
}

export function analyzePhpFile(relativePath: string, text: string): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language: "php", nodes: [], relationships: [], imports: [] };
  const masked = maskPhpSource(text);
  const tokens = tokenize(masked).filter((token) => token.kind !== "newline");
  const lines = linesOf(text);
  const nodes: WikiNode[] = [];
  const nodeIds = new Map<string, WikiNode>();
  const types = new Map<string, PhpTypeInfo>();
  const functions = new Map<string, string>();
  const relationships: CallRelationship[] = [];
  const declarations: Array<{ node: WikiNode; owner: PhpTypeInfo | null; bodyStart: number; bodyEnd: number }> = [];
  const imports: WikiImport[] = [];
  lines.forEach((raw, index) => {
    const match = /^use\s+([\\\w]+)(?:\s+as\s+(\w+))?\s*;/.exec(raw.trim());
    if (match) {
      const full = match[1]!.replaceAll("\\", ".");
      const last = full.split(".").pop()!;
      imports.push({ source: full, imported: last, local: match[2] ?? last, line: index + 1 });
    }
  });

  const addNode = (node: WikiNode): WikiNode => {
    const existing = nodeIds.get(node.id);
    if (existing) return existing;
    nodeIds.set(node.id, node);
    nodes.push(node);
    return node;
  };
  const addTypeEdge = (caller: string, typeRaw: string, line: number): void => {
    const simple = typeRaw.replace(/^\\+/, "").split("\\").pop()!.replace(/^\\+/, "");
    if (simple === "" || PHP_PRIMITIVES.has(simple.toLowerCase())) return;
    const target = types.get(simple);
    relationships.push({
      caller,
      callee: target ? target.nodeId : simple,
      call_line: line,
      is_resolved: Boolean(target),
    });
  };
  const skipAttributes = (index: number): number => {
    if (tokens[index]?.text !== "#" || tokens[index + 1]?.text !== "[") return index;
    let depth = 0;
    for (let i = index + 1; i < tokens.length; i += 1) {
      if (tokens[i]!.text === "[") depth += 1;
      else if (tokens[i]!.text === "]") { depth -= 1; if (depth === 0) return i + 1; }
    }
    return index + 1;
  };

  const parseFunctionNode = (
    functionKeyword: number,
    declStart: number,
    owner: PhpTypeInfo | null,
  ): { node: WikiNode | null; next: number } => {
    let i = functionKeyword + 1;
    if (tokens[i]?.text === "&") i += 1;
    const nameToken = tokens[i];
    if (!nameToken || nameToken.kind !== "identifier") return { node: null, next: i + 1 };
    const name = nameToken.text;
    i += 1;
    if (tokens[i]?.text !== "(") return { node: null, next: i };
    const closeParen = matchBrace(tokens, i);
    const { params, promoted } = extractPhpParams(tokens, i, closeParen);
    let after = closeParen + 1;
    // Optional return type `: Type`.
    if (tokens[after]?.text === ":") {
      after += 1;
      while (after < tokens.length && tokens[after]!.text !== "{" && tokens[after]!.text !== ";") after += 1;
    }
    let bodyStart = -1;
    let bodyEnd = -1;
    let endLine = tokens[Math.max(closeParen, after - 1)]?.line ?? nameToken.line;
    let next = after;
    if (tokens[after]?.text === "{") {
      const close = matchBrace(tokens, after);
      bodyStart = tokens[after]!.end;
      bodyEnd = tokens[close]!.start;
      endLine = tokens[close]!.line;
      next = close + 1;
    } else if (tokens[after]?.text === ";") {
      endLine = tokens[after]!.line;
      next = after + 1;
    }
    const logical = owner ? `${owner.name}.${name}` : name;
    const startLine = tokens[declStart]?.line ?? tokens[functionKeyword]!.line;
    const node = makeNode({
      relativePath,
      name: logical,
      logicalName: logical,
      componentType: owner ? "method" : "function",
      nodeType: owner ? "method" : "function",
      language: "php",
      lines,
      startLine,
      endLine,
      parameters: params.length > 0 ? params : null,
      className: owner ? owner.name : null,
      qualifiedName: logical,
      displayName: `${owner ? "method" : "function"} ${logical}`,
      docstring: precedingDocstring(lines, startLine),
    });
    addNode(node);
    if (owner) {
      owner.methods.set(name, node.id);
      for (const promo of promoted) {
        owner.fields.set(promo.name, promo.type);
        addTypeEdge(owner.nodeId, promo.type, startLine);
      }
    } else {
      functions.set(name, node.id);
    }
    if (bodyStart >= 0) declarations.push({ node, owner, bodyStart, bodyEnd });
    return { node, next };
  };

  const parseClassBody = (bodyStart: number, bodyEnd: number, info: PhpTypeInfo): void => {
    let i = bodyStart;
    while (i < bodyEnd) {
      const token = tokens[i]!;
      if (token.text === ";" || token.text === "}") { i += 1; continue; }
      const declStart = i;
      // Skip attributes/modifiers.
      let sawModifiers = false;
      while (i < bodyEnd) {
        const t = tokens[i]!;
        if (t.text === "#" && tokens[i + 1]?.text === "[") { i = skipAttributes(i); sawModifiers = true; continue; }
        if (PHP_MODIFIERS.has(t.text.toLowerCase())) { i += 1; sawModifiers = true; continue; }
        break;
      }
      if (i >= bodyEnd) break;
      const current = tokens[i]!;
      if (current.text === "function") {
        const { next } = parseFunctionNode(i, declStart, info);
        i = Math.max(next, i + 1);
        continue;
      }
      if (current.text === "use") {
        // Trait use inside class, including qualified names and adaptation blocks.
        const endIdx = findSemicolon(tokens, i, bodyEnd);
        let j = i + 1;
        const usedTraits: string[] = [];
        while (j < endIdx) {
          const tok = tokens[j]!;
          if (tok.kind === "identifier") {
            const parts = [tok.text];
            j += 1;
            while (j + 1 < endIdx && tokens[j]!.text === "\\" && tokens[j + 1]?.kind === "identifier") {
              parts.push(tokens[j + 1]!.text);
              j += 2;
            }
            usedTraits.push(parts.join("\\").split("\\").pop()!);
            continue;
          }
          if (tok.text === "{") break;
          j += 1;
        }
        const line = tokens[declStart]?.line ?? current.line;
        for (const trait of usedTraits) {
          if (!info.traits.includes(trait)) info.traits.push(trait);
          const target = types.get(trait);
          relationships.push({
            caller: info.nodeId,
            callee: target ? target.nodeId : trait,
            call_line: line,
            is_resolved: Boolean(target),
          });
        }
        i = endIdx + 1;
        continue;
      }
      if (current.text === "const" || current.text === "case") {
        i = findSemicolon(tokens, i, bodyEnd) + 1;
        continue;
      }
      // Property declaration: [type] $var [= ...];
      let j = i;
      let typeName = "";
      let varName = "";
      while (j < bodyEnd) {
        const tok = tokens[j]!;
        if (tok.kind === "identifier" && tok.text.startsWith("$")) {
          varName = tok.text;
          j += 1;
          break;
        }
        if (tok.kind === "identifier" && !PHP_MODIFIERS.has(tok.text.toLowerCase())) typeName = tok.text;
        if (tok.text === "?") { j += 1; continue; }
        if (tok.text === "\\" || tok.text === "|" || tok.text === "&" || tok.text === ".") { j += 1; continue; }
        if (tok.text === "(" || tok.text === "{" || tok.text === ";" || tok.text === "=") break;
        j += 1;
      }
      if (varName !== "") {
        const line = tokens[declStart]?.line ?? token.line;
        if (typeName !== "") {
          info.fields.set(varName, typeName);
          addTypeEdge(info.nodeId, typeName, line);
        }
      }
      i = findSemicolon(tokens, j, bodyEnd) + 1;
      void sawModifiers;
    }
  };

  const parseClass = (keywordIndex: number, declStart: number, kind: string): number => {
    let i = keywordIndex + 1;
    const nameToken = tokens[i];
    if (!nameToken || nameToken.kind !== "identifier") return i + 1;
    const name = nameToken.text;
    i += 1;
    const bases: string[] = [];
    while (i < tokens.length && tokens[i]!.text !== "{") {
      const t = tokens[i]!.text;
      if (t === "extends" || t === "implements") {
        i += 1;
        while (i < tokens.length && tokens[i]!.text !== "{" && tokens[i]!.text !== "extends" && tokens[i]!.text !== "implements") {
          const tok = tokens[i]!;
          if (tok.kind === "identifier") {
            const parts = [tok.text];
            i += 1;
            while (i + 1 < tokens.length && tokens[i]!.text === "\\" && tokens[i + 1]?.kind === "identifier") {
              parts.push(tokens[i + 1]!.text);
              i += 2;
            }
            bases.push(parts.join("\\"));
            continue;
          }
          i += 1;
        }
        continue;
      }
      i += 1;
    }
    if (tokens[i]?.text !== "{") return i;
    const close = matchBrace(tokens, i);
    const startLine = tokens[declStart]?.line ?? tokens[keywordIndex]!.line;
    const componentType = kind === "trait" ? "trait" : kind;
    const node = makeNode({
      relativePath,
      name,
      logicalName: name,
      componentType,
      nodeType: kind,
      language: "php",
      lines,
      startLine,
      endLine: tokens[close]!.line,
      baseClasses: bases.length > 0 ? bases : null,
      qualifiedName: name,
      displayName: `${kind} ${name}`,
      docstring: precedingDocstring(lines, startLine),
    });
    addNode(node);
    const info: PhpTypeInfo = types.get(name) ?? {
      name,
      nodeId: node.id,
      methods: new Map(),
      fields: new Map(),
      bases: bases.map((base) => base.split("\\").pop()!),
      traits: [],
      kind,
    };
    types.set(name, info);
    for (const base of bases) {
      const simple = base.split("\\").pop()!;
      const target = types.get(simple);
      relationships.push({
        caller: node.id,
        callee: target ? target.nodeId : base.replaceAll("\\", "."),
        call_line: startLine,
        is_resolved: Boolean(target),
      });
    }
    parseClassBody(i + 1, close, info);
    return close + 1;
  };

  const parseTopLevel = (start: number, end: number): void => {
    let i = start;
    while (i < end) {
      const token = tokens[i]!;
      if (token.text === ";" || token.text === "?") { i += 1; continue; }
      if (token.text === "<" && tokens[i + 1]?.text === "?") {
        while (i < end && tokens[i]!.text !== "php") i += 1;
        i += 1;
        continue;
      }
      if (token.text === "declare" || token.text === "namespace" || token.text === "use" || token.text === "const") {
        // `namespace X { ... }` vs `namespace X;`
        if (token.text === "namespace") {
          let j = i + 1;
          while (j < end && tokens[j]!.text !== "{" && tokens[j]!.text !== ";") j += 1;
          if (tokens[j]?.text === "{") {
            const close = matchBrace(tokens, j);
            parseTopLevel(j + 1, close);
            i = close + 1;
            continue;
          }
          i = j < end ? j + 1 : end;
          continue;
        }
        i = findSemicolon(tokens, i, end) + 1;
        continue;
      }
      const declStart = i;
      while (i < end && (PHP_MODIFIERS.has(tokens[i]!.text.toLowerCase()) || tokens[i]!.text === "abstract" || tokens[i]!.text === "final" || tokens[i]!.text === "readonly")) i += 1;
      if (i >= end) break;
      const current = tokens[i]!;
      if (current.text === "class" || current.text === "interface" || current.text === "trait" || current.text === "enum") {
        i = parseClass(i, declStart, current.text);
        continue;
      }
      if (current.text === "function") {
        const { next } = parseFunctionNode(i, declStart, null);
        i = Math.max(next, i + 1);
        continue;
      }
      if (current.text === "{") { i = matchBrace(tokens, i) + 1; continue; }
      i = findSemicolon(tokens, i, end) + 1;
      if (i <= declStart) i = declStart + 1;
    }
  };

  parseTopLevel(0, tokens.length);

  // Calls and receiver resolution.
  const resolveMethod = (info: PhpTypeInfo | undefined, method: string, baseOnly = false): string | null => {
    if (!info) return null;
    if (!baseOnly && info.methods.has(method)) return info.methods.get(method)!;
    const queue = baseOnly ? [...info.bases] : [...info.traits, ...info.bases];
    const seenTypes = new Set<string>();
    while (queue.length > 0) {
      const base = queue.shift()!;
      if (seenTypes.has(base)) continue;
      seenTypes.add(base);
      const baseInfo = types.get(base);
      if (!baseInfo) continue;
      if (!baseOnly && baseInfo.methods.has(method)) return baseInfo.methods.get(method)!;
      if (baseOnly) queue.push(...baseInfo.bases);
      else queue.push(...baseInfo.traits, ...baseInfo.bases);
    }
    return null;
  };
  const seenRel = new Set<string>();
  const pushRel = (caller: string, callee: string, line: number | null, resolved: boolean): void => {
    if (!callee || caller === callee) return;
    const key = `${caller}\u0000${callee}`;
    if (seenRel.has(key)) return;
    seenRel.add(key);
    relationships.push({ caller, callee, call_line: line, is_resolved: resolved });
  };
  for (const decl of declarations) {
    const slice = text.slice(decl.bodyStart, decl.bodyEnd);
    const offset = lineAt(text, decl.bodyStart) - 1;
    const localVars = new Map<string, string>();
    for (const match of slice.matchAll(/\$([A-Za-z_]\w*)\s*=\s*new\s+([\\\w]+)/g)) {
      localVars.set(`$${match[1]!}`, match[2]!.replaceAll("\\", ".").split(".").pop()!);
    }
    for (const call of parsePhpCalls(slice, offset)) {
      if (call.kind === "new") {
        const simple = call.name.split(".").pop()!;
        const target = types.get(simple);
        pushRel(
          decl.owner ? decl.owner.nodeId : decl.node.id,
          target ? target.nodeId : call.name,
          call.line,
          Boolean(target),
        );
        continue;
      }
      if (call.kind === "member" || call.kind === "static") {
        const receiver = call.receiver ?? "";
        let info: PhpTypeInfo | undefined = decl.owner ?? undefined;
        if (receiver === "$this" || receiver === "" || receiver === "self" || receiver === "static") {
          info = decl.owner ?? undefined;
        } else if (receiver === "parent") {
          const target = resolveMethod(decl.owner ?? undefined, call.name, true);
          if (target) pushRel(decl.node.id, target, call.line, true);
          continue;
        } else {
          const typeName = (receiver.startsWith("$")
            ? localVars.get(receiver) ?? decl.owner?.fields.get(receiver)
            : receiver) ?? receiver;
          info = types.get(simpleName(typeName));
        }
        const target = resolveMethod(info, call.name);
        if (target) {
          pushRel(decl.node.id, target, call.line, true);
        } else {
          const ownerName = info?.name ?? (receiver.startsWith("$") ? receiver : receiver || decl.owner?.name || "");
          pushRel(decl.node.id, `${ownerName}.${call.name}`, call.line, false);
        }
        continue;
      }
      // Plain function call.
      const target = functions.get(call.name) ?? functions.get(call.name.split(".").pop() ?? call.name);
      if (target) {
        pushRel(decl.node.id, target, call.line, true);
      } else {
        pushRel(decl.node.id, call.name, call.line, false);
      }
    }
  }

  // Resolve same-file type references discovered after the declaration site.
  for (const rel of relationships) {
    if (rel.is_resolved) continue;
    const simple = rel.callee.includes("\\") ? rel.callee.split("\\").pop()! : rel.callee.split(".").pop()!;
    const target = types.get(simple);
    if (target && target.nodeId !== rel.caller) {
      rel.callee = target.nodeId;
      rel.is_resolved = true;
    }
  }
  return {
    relative_path: relativePath,
    language: "php",
    nodes,
    relationships: dedupeRelationships(relationships),
    imports,
  };
}

function simpleName(typeName: string | undefined): string {
  return (typeName ?? "").split(".").pop() ?? "";
}

function findSemicolon(tokens: readonly WikiToken[], start: number, limit: number): number {
  let depth = 0;
  for (let i = start; i < limit; i += 1) {
    const t = tokens[i]!.text;
    if (t === "(" || t === "[" || t === "{") depth += 1;
    else if (t === ")" || t === "]" || t === "}") {
      if (depth === 0) return i;
      depth -= 1;
    } else if (t === ";" && depth === 0) return i;
  }
  return limit;
}
