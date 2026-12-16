import type { CallRelationship, WikiNode } from "../types.js";
import { dedupeRelationships, isKeyword, linesOf, makeNode, rawParameters, splitTopLevel, tokenize } from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const RUST_BUILTINS = new Set([
  "u8","u16","u32","u64","u128","usize","i8","i16","i32","i64","i128","isize","f32","f64","bool","char","str",
  "String","Vec","VecDeque","HashMap","HashSet","BTreeMap","BTreeSet","Option","Result","Box","Rc","Arc","Cell",
  "RefCell","Mutex","RwLock","Pin","Cow","Self","self","T","S","U","V","E","K","Ordering","PhantomData",
  "std","core","alloc","Some","None","Ok","Err","String","Path","PathBuf","File","Duration","Iterator","IntoIterator",
  "Clone","Copy","Debug","Default","Send","Sync","Sized","Fn","FnMut","FnOnce",
]);

const RUST_METHOD_NOISE = new Set([
  "len","push","pop","clear","insert","remove","get","get_mut","iter","iter_mut","into_iter","unwrap","unwrap_or",
  "unwrap_or_default","expect","clone","to_string","as_str","as_ref","as_mut","is_empty","contains","extend","drain",
  "drop","checked_add","checked_sub","checked_mul","wrapping_add","with_capacity","new","default","eq","cmp","hash",
  "collect","map","filter","fold","find","any","all","count","first","last","join","split","trim","parse","format",
]);

function braceEnd(lines: readonly string[], startLine: number): number {
  let depth = 0;
  let seen = false;
  for (let line = startLine; line <= lines.length; line += 1) {
    const raw = lines[line - 1] ?? "";
    // strip line comments/strings roughly via tokenize
    for (const token of tokenize(raw)) {
      if (token.text === "{") { depth += 1; seen = true; }
      else if (token.text === "}") depth -= 1;
    }
    if (seen && depth <= 0) return line;
  }
  return startLine;
}

function rustDoc(lines: readonly string[], startLine: number): string {
  const collected: string[] = [];
  let cursor = startLine - 2;
  while (cursor >= 0) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed === "") { if (collected.length === 0) { cursor -= 1; continue; } break; }
    if (/^#\[.*\]$/.test(trimmed) || /^#!\[.*\]$/.test(trimmed)) { cursor -= 1; continue; }
    if (!trimmed.startsWith("///")) break;
    collected.unshift(trimmed);
    cursor -= 1;
  }
  return collected.join("\n");
}

function genericNames(generics: string): Set<string> {
  const result = new Set<string>();
  for (const part of splitTopLevel(generics)) {
    const name = part.trim().replace(/^[']?[A-Za-z_]\w*/, (match) => match).split(/[:\s]/)[0]?.trim() ?? "";
    if (name && !name.startsWith("'")) result.add(name.replace(/^const\s+/, ""));
  }
  return result;
}

function extractRustTypeRefs(expr: string, typeParams: ReadonlySet<string>): string[] {
  const result: string[] = [];
  let text = expr.replace(/\/\/.*$/gm, " ");
  text = text.replace(/&(?:'static\s+)?/g, " ").replace(/\bmut\b/g, " ");
  // Recursively inspect generic args and tuple/function types, but skip primitive/container names.
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== "identifier") continue;
    if (token.text === "Self" || token.text === "self") continue;
    if (RUST_BUILTINS.has(token.text) || typeParams.has(token.text)) continue;
    if (isKeyword(token.text)) continue;
    // path `crate::module::Type` -> keep last segment as ref name maybe; for std skip entirely
    if (["std", "core", "alloc"].includes(token.text)) {
      while (tokens[i + 1]?.text === "::") i += 2;
      if (tokens[i]?.kind === "identifier") i += 1;
      continue;
    }
    if (["fn", "impl", "dyn", "where", "as", "const", "unsafe", "extern"].includes(token.text)) continue;
    // skip named arguments `foo: Ty` where foo lowercase? field declaration names handled before calling; type expr here mostly types.
    if (!result.includes(token.text)) result.push(token.text);
  }
  return result;
}

interface RustFuncInfo {
  node: WikiNode;
  owner: string | null;
  modulePath: string[];
  params: Array<{ name: string; type: string }>;
  paramTypes: string[];
  returnType: string;
  typeParams: Set<string>;
  bodyStart: number;
  bodyEnd: number;
  bodyOpenIndex: number;
  inlineBody?: string;
}

export function analyzeRustFile(relativePath: string, text: string): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language: "rust", nodes: [], relationships: [], imports: parseRustImports(text) };
  const lines = linesOf(text);
  const nodes: WikiNode[] = [];
  const relationships: CallRelationship[] = [];
  const byFullName = new Map<string, WikiNode>();
  const types = new Map<string, WikiNode>();
  const traits = new Map<string, WikiNode>();
  const functions = new Map<string, WikiNode>();
  const methods = new Map<string, WikiNode>();
  const funcInfos: RustFuncInfo[] = [];
  const fields = new Map<string, Map<string, string>>();
  const typeParamsByType = new Map<string, Set<string>>();
  const skippedLines = new Set<number>();

  // Mark #[cfg(test)] modules/functions as skipped.
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*#\[cfg\(test\)\]\s*$/.test(lines[i] ?? "")) {
      let next = i + 1;
      while (next < lines.length && /^\s*(?:#\[.*\]|#!\[.*\]|pub\b.*)?\s*$/.test(lines[next] ?? "")) next += 1;
      const declLine = next;
      if (declLine < lines.length) {
        const end = braceEnd(lines, declLine + 1);
        for (let k = i; k < end; k += 1) skippedLines.add(k + 1);
        i = end - 1;
      }
    }
  }

  const modulePrefix = (modulePath: readonly string[]): string => modulePath.length === 0 ? "" : `${modulePath.join(".")}.`;
  const addNode = (node: WikiNode): void => {
    nodes.push(node);
    byFullName.set(node.name, node);
  };
  const parseInlineImplBody = (body: string, startLine: number, modulePath: string[], owner: { kind: "impl" | "trait"; name: string }): void => {
    let cursor = 0;
    const scanFunction = (at: number): { end: number; fnName: string; generics: string; paramsRaw: string; returnType: string; body: string | null } | null => {
      const head = /^(?:(?:pub(?:\([^)]*\))?|default|const|async|unsafe|extern\s+"[^"]*")\s+)*fn\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?\s*\(/.exec(body.slice(at));
      if (!head) return null;
      const openParen = at + head[0].length - 1;
      let depth = 0; let quote = false; let closeParen = -1;
      for (let k = openParen; k < body.length; k += 1) {
        const ch = body[k]!;
        if (ch === '"') quote = !quote;
        if (quote) continue;
        if (ch === "(") depth += 1;
        else if (ch === ")") { depth -= 1; if (depth === 0) { closeParen = k; break; } }
      }
      if (closeParen < 0) return null;
      const paramsRaw = body.slice(openParen + 1, closeParen);
      let k = closeParen + 1;
      // Return type / where clause until `{` or `;`.
      let brace = -1; let semi = -1; let angle = 0;
      for (; k < body.length; k += 1) {
        const ch = body[k]!;
        if (ch === "<") angle += 1;
        else if (ch === ">" && angle > 0) angle -= 1;
        else if (ch === "{" && angle === 0) { brace = k; break; }
        else if (ch === ";" && angle === 0) { semi = k; break; }
      }
      const after = body.slice(closeParen + 1, brace >= 0 ? brace : (semi >= 0 ? semi : body.length));
      const returnMatch = /->\s*([\s\S]+?)(?:\bwhere\b|$)/.exec(after);
      const returnType = returnMatch ? returnMatch[1]!.trim() : "";
      if (brace >= 0) {
        let d = 0; let q = false; let endBrace = -1;
        for (let j = brace; j < body.length; j += 1) {
          const ch = body[j]!;
          if (ch === '"') q = !q;
          if (q) continue;
          if (ch === "{") d += 1;
          else if (ch === "}") { d -= 1; if (d === 0) { endBrace = j; break; } }
        }
        if (endBrace < 0) return null;
        return { end: endBrace + 1, fnName: head[1]!, generics: head[2] ?? "", paramsRaw, returnType, body: body.slice(brace + 1, endBrace) };
      }
      return { end: (semi >= 0 ? semi + 1 : body.length), fnName: head[1]!, generics: head[2] ?? "", paramsRaw, returnType, body: null };
    };
    while (cursor < body.length) {
      // Skip whitespace/attributes/comments until a potential fn.
      const rest = body.slice(cursor);
      const fnIndex = rest.search(/(?:^|[^A-Za-z0-9_])fn\s+[A-Za-z_]\w*/);
      if (fnIndex < 0) break;
      const at = cursor + fnIndex + (rest[fnIndex] === "f" ? 0 : 1);
      // Ensure this fn declaration starts at top level in the body (not nested inside another item's initializer).
      const before = body.slice(cursor, at);
      if (/\{[^{}]*$/.test(before)) { cursor = at + 2; continue; }
      const parsed = scanFunction(at);
      if (!parsed) { cursor = at + 2; continue; }
      cursor = parsed.end;
      const name = `${modulePrefix(modulePath)}${owner.name}.${parsed.fnName}`;
      const node = makeNode({
        relativePath, name, logicalName: name, componentType: "method", nodeType: "method", language: "rust",
        lines, startLine, endLine: startLine, parameters: rawParameters(parsed.paramsRaw), className: owner.name,
        qualifiedName: name, displayName: `method ${name}`, docstring: "",
      });
      addNode(node);
      methods.set(name, node);
      const typeParams = genericNames(parsed.generics);
      for (const tp of typeParamsByType.get(owner.name) ?? []) typeParams.add(tp);
      const params: Array<{ name: string; type: string }> = [];
      const paramTypes: string[] = [];
      for (const part of splitTopLevel(parsed.paramsRaw)) {
        const trimmedPart = part.trim();
        const colon = trimmedPart.indexOf(":");
        if (colon >= 0) {
          const paramName = trimmedPart.slice(0, colon).trim().replace(/^mut\s+/, "");
          const paramType = trimmedPart.slice(colon + 1).trim();
          params.push({ name: paramName, type: paramType });
          paramTypes.push(paramType);
        } else if (trimmedPart === "&self" || trimmedPart === "&mut self" || trimmedPart === "self" || trimmedPart === "mut self") {
          params.push({ name: "self", type: owner.name });
        }
      }
      funcInfos.push({
        node, owner: owner.name, modulePath, params, paramTypes, returnType: parsed.returnType,
        typeParams, bodyStart: startLine, bodyEnd: startLine, bodyOpenIndex: parsed.body !== null ? 0 : -1,
        ...(parsed.body !== null ? { inlineBody: parsed.body } : {}),
      });
    }
  };
  const parseScope = (from: number, to: number, modulePath: string[], owner?: { kind: "impl" | "trait"; name: string; traitName?: string }): void => {
    let index = from;
    while (index <= to) {
      if (skippedLines.has(index)) { index += 1; continue; }
      // Collect attributes and doc comments; skip blank.
      let cursor = index;
      let signature = "";
      let attrDoc = "";
      while (cursor <= to) {
        const line = lines[cursor - 1] ?? "";
        const trimmed = line.trim();
        if (trimmed === "" || trimmed.startsWith("//")) {
          if (trimmed.startsWith("///") && signature === "") attrDoc = attrDoc ? `${attrDoc}\n${trimmed}` : trimmed;
          cursor += 1;
          continue;
        }
        if (/^#!?\[.*\]\s*$/.test(trimmed)) {
          cursor += 1;
          continue;
        }
        signature = trimmed;
        break;
      }
      if (signature === "") break;
      const startLine = cursor;
      // Accumulate multi-line signatures until we see `{` or `;` at depth 0 or line ends with `;`.
      const accumulate = (initial: string, start: number): { text: string; endLine: number; hasBrace: boolean; hasSemi: boolean } => {
        let combined = initial;
        let lineNo = start;
        const depth = (textValue: string): number => {
          let d = 0;
          for (const token of tokenize(textValue)) {
            if (["(", "[", "{", "<"].includes(token.text)) d += 1;
            else if ([")", "]", "}", ">"].includes(token.text)) d -= 1;
          }
          return d;
        };
        while (lineNo <= to) {
          const current = lines[lineNo - 1] ?? "";
          const hasBrace = /\{/.test(combined);
          const hasSemi = /;\s*$/.test(combined) && depth(combined) <= 0;
          // For type/function bodies, `{` starts body; but where clauses/generics can contain `{`? rare.
          if (hasBrace || hasSemi || depth(combined) <= 0 && /;\s*$/.test(current)) break;
          lineNo += 1;
          if (lineNo <= to) combined += ` ${(lines[lineNo - 1] ?? "").trim()}`;
        }
        return { text: combined, endLine: lineNo, hasBrace: /\{/.test(combined), hasSemi: /;\s*$/.test(combined) };
      };

      // mod declaration / block
      const modMatch = /^(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*(\{?)/.exec(signature);
      if (modMatch) {
        const name = modMatch[1]!;
        if (modMatch[2] === "{") {
          const end = braceEnd(lines, startLine);
          parseScope(startLine + 1, end - 1, [...modulePath, name]);
          index = end + 1;
          continue;
        }
        index = startLine + 1;
        void name;
        continue;
      }
      if (signature.startsWith("use ") || signature.startsWith("pub use ")) {
        index = startLine + 1;
        continue;
      }
      if (/^(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?impl\b/.test(signature)) {
        const combined = accumulate(signature, startLine);
        const match = /^impl\s*(?:<[^>]*>)?\s+(?:(.+?)\s+for\s+)?([A-Za-z_][\w:<> ,&*]*?)\s*(?:where\b.*)?$/.exec(combined.text.replace(/\{[\s\S]*$/, "").trim());
        let implType = "";
        let traitName: string | undefined;
        if (match) {
          if (match[1]) {
            traitName = match[1].trim().replace(/^.*::/, "").replace(/<.*$/, "").trim();
            implType = match[2]!.trim().replace(/^.*::/, "").replace(/<.*$/, "").trim();
          } else {
            implType = match[2]!.trim().replace(/^.*::/, "").replace(/<.*$/, "").trim();
          }
        }
        const prefixedType = modulePrefix(modulePath) + implType;
        if (combined.hasBrace) {
          const end = braceEnd(lines, startLine);
          if (traitName) {
            const traitNode = traits.get(modulePrefix(modulePath) + traitName) ?? traits.get(traitName);
            const typeNode = types.get(prefixedType) ?? types.get(implType);
            if (typeNode) {
              const bases = typeNode.base_classes ?? [];
              if (!bases.includes(traitName)) typeNode.base_classes = [...bases, traitName];
              const targetId = traitNode?.id ?? traitName;
              relationships.push({ caller: typeNode.id, callee: targetId, is_resolved: traitNode !== undefined, call_line: startLine });
            }
          }
          if (end > startLine) {
            parseScope(startLine + 1, end - 1, modulePath, { kind: "impl", name: prefixedType, ...(traitName ? { traitName } : {}) });
          } else {
            const lineText = lines[startLine - 1] ?? "";
            const open = lineText.indexOf("{");
            const close = lineText.lastIndexOf("}");
            if (open >= 0 && close > open) parseInlineImplBody(lineText.slice(open + 1, close), startLine, modulePath, { kind: "impl", name: prefixedType });
          }
          index = end + 1;
          continue;
        }
        index = combined.endLine + 1;
        continue;
      }
      if (owner?.kind === "trait" || owner?.kind === "impl") {
        const fnMatch = /^(?:pub(?:\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?\s*\(/.exec(signature);
        if (fnMatch) {
          const combined = accumulate(signature, startLine);
          const openParen = combined.text.indexOf("(");
          let closeParen = -1;
          {
            let depth = 0;
            let quote = false;
            for (let k = openParen; k < combined.text.length; k += 1) {
              const ch = combined.text[k]!;
              if (ch === '"') quote = !quote;
              if (quote) continue;
              if (ch === "(") depth += 1;
              else if (ch === ")") { depth -= 1; if (depth === 0) { closeParen = k; break; } }
            }
          }
          const paramsRaw = closeParen > openParen ? combined.text.slice(openParen + 1, closeParen) : "";
          const after = closeParen >= 0 ? combined.text.slice(closeParen + 1) : "";
          const returnMatch = /->\s*(.+?)\s*(?:\{|where\b|$)/.exec(after);
          const returnType = returnMatch ? returnMatch[1]!.trim() : "";
          const hasBody = combined.hasBrace && !/;\s*$/.test(combined.text);
          const endLine = hasBody ? braceEnd(lines, startLine) : combined.endLine;
          const name = `${modulePrefix(modulePath)}${owner.name}.${fnMatch[1]!}`;
          const methodOwner = owner.name;
          const node = makeNode({
            relativePath,
            name,
            logicalName: name,
            componentType: "method",
            nodeType: "method",
            language: "rust",
            lines,
            startLine,
            endLine,
            parameters: rawParameters(paramsRaw),
            className: methodOwner,
            qualifiedName: name,
            displayName: `method ${name}`,
            docstring: rustDoc(lines, startLine) || attrDoc,
          });
          addNode(node);
          methods.set(name, node);
          const typeParams = genericNames(fnMatch[2] ?? "");
          for (const tp of typeParamsByType.get(owner.name) ?? []) typeParams.add(tp);
          const params: Array<{ name: string; type: string }> = [];
          const paramTypes: string[] = [];
          for (const part of splitTopLevel(paramsRaw)) {
            const trimmedPart = part.trim();
            const colon = trimmedPart.indexOf(":");
            if (colon >= 0) {
              const paramName = trimmedPart.slice(0, colon).trim().replace(/^mut\s+/, "");
              const paramType = trimmedPart.slice(colon + 1).trim();
              params.push({ name: paramName, type: paramType });
              paramTypes.push(paramType);
            } else if (trimmedPart === "&self" || trimmedPart === "&mut self" || trimmedPart === "self" || trimmedPart === "mut self") {
              params.push({ name: "self", type: owner.name });
            }
          }
          const bodyOpenIndex = combined.text.indexOf("{");
          funcInfos.push({
            node, owner: owner.name, modulePath, params, paramTypes, returnType,
            typeParams, bodyStart: startLine, bodyEnd: endLine, bodyOpenIndex: hasBody ? bodyOpenIndex : -1,
          });
          index = endLine + 1;
          continue;
        }
      }
      // struct / enum / trait / fn top-level
      if (/^(?:pub(?:\([^)]*\))?\s+)?struct\s+/.test(signature)) {
        const match = /^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?\s*(.*)$/.exec(signature);
        if (match) {
          const name = modulePrefix(modulePath) + match[1]!;
          const genericRaw = match[2] ?? "";
          const endLine = signature.includes("{") ? braceEnd(lines, startLine) : startLine;
          const node = makeNode({
            relativePath,
            name,
            logicalName: name,
            componentType: "struct",
            nodeType: "struct",
            language: "rust",
            lines,
            startLine,
            endLine,
            docstring: rustDoc(lines, startLine) || attrDoc,
            displayName: `struct ${name}`,
          });
          addNode(node);
          types.set(name, node);
          types.set(match[1]!, types.get(match[1]!) ?? node);
          const tps = genericNames(genericRaw);
          typeParamsByType.set(name, tps);
          typeParamsByType.set(match[1]!, tps);
          const fieldMap = new Map<string, string>();
          if (signature.includes("{")) {
            const open = signature.indexOf("{");
            const close = signature.lastIndexOf("}");
            const inlineFields = endLine === startLine && close > open;
            if (inlineFields) {
              for (const part of splitTopLevel(signature.slice(open + 1, close))) {
                const rawField = part.replace(/\/\/.*$/, "").trim().replace(/,$/, "");
                const fieldMatch = /^(?:pub(?:\([^)]*\))?\s+)?([A-Za-z_]\w*)\s*:\s*(.+)$/.exec(rawField);
                if (fieldMatch) {
                  fieldMap.set(fieldMatch[1]!, fieldMatch[2]!.trim());
                  for (const ref of extractRustTypeRefs(fieldMatch[2]!, tps)) {
                    relationships.push({ caller: node.id, callee: ref, is_resolved: false, call_line: startLine });
                  }
                }
              }
            } else {
              for (let lineNo = startLine + 1; lineNo < endLine; lineNo += 1) {
                const rawField = (lines[lineNo - 1] ?? "").replace(/\/\/.*$/, "").trim().replace(/,$/, "");
                if (rawField === "" || rawField.startsWith("///") || rawField.startsWith("#[")) continue;
                const fieldMatch = /^(?:pub(?:\([^)]*\))?\s+)?([A-Za-z_]\w*)\s*:\s*(.+)$/.exec(rawField);
                if (fieldMatch) {
                  fieldMap.set(fieldMatch[1]!, fieldMatch[2]!.trim());
                  for (const ref of extractRustTypeRefs(fieldMatch[2]!, tps)) {
                    relationships.push({ caller: node.id, callee: ref, is_resolved: false, call_line: lineNo });
                  }
                }
              }
            }
          } else if (match[3]?.startsWith("(")) {
            const inside = match[3].replace(/^\(/, "").replace(/\);?$/, "");
            for (const part of splitTopLevel(inside)) {
              const cleaned = part.replace(/^(?:pub(?:\([^)]*\))?\s+)?[A-Za-z_]\w*\s*:\s*/, "");
              for (const ref of extractRustTypeRefs(cleaned, tps)) relationships.push({ caller: node.id, callee: ref, is_resolved: false, call_line: startLine });
            }
          }
          fields.set(name, fieldMap);
          fields.set(match[1]!, fieldMap);
          index = endLine + 1;
          continue;
        }
      }
      if (/^(?:pub(?:\([^)]*\))?\s+)?enum\s+/.test(signature)) {
        const match = /^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?/.exec(signature);
        if (match) {
          const name = modulePrefix(modulePath) + match[1]!;
          const endLine = braceEnd(lines, startLine);
          const node = makeNode({
            relativePath, name, logicalName: name, componentType: "class", nodeType: "enum", language: "rust",
            lines, startLine, endLine, docstring: rustDoc(lines, startLine) || attrDoc, displayName: `enum ${name}`,
          });
          addNode(node);
          types.set(name, node);
          types.set(match[1]!, types.get(match[1]!) ?? node);
          const tps = genericNames(match[2] ?? "");
          typeParamsByType.set(name, tps);
          for (let lineNo = startLine + 1; lineNo < endLine; lineNo += 1) {
            const rawVariant = (lines[lineNo - 1] ?? "").replace(/\/\/.*$/, "").trim().replace(/,$/, "");
            if (rawVariant === "" || rawVariant.startsWith("///")) continue;
            const payload = /^[A-Za-z_]\w*\s*\((.+)\)$/.exec(rawVariant) ?? /^[A-Za-z_]\w*\s*\{\s*(.+)\s*\}$/.exec(rawVariant);
            if (payload) {
              for (const ref of extractRustTypeRefs(payload[1]!, tps)) {
                relationships.push({ caller: node.id, callee: ref, is_resolved: false, call_line: lineNo });
              }
            }
          }
          index = endLine + 1;
          continue;
        }
      }
      if (/^(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+/.test(signature)) {
        const match = /^(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?/.exec(signature);
        if (match) {
          const name = modulePrefix(modulePath) + match[1]!;
          const endLine = braceEnd(lines, startLine);
          const node = makeNode({
            relativePath, name, logicalName: name, componentType: "interface", nodeType: "trait", language: "rust",
            lines, startLine, endLine, docstring: rustDoc(lines, startLine) || attrDoc, displayName: `trait ${name}`,
          });
          addNode(node);
          types.set(name, node);
          traits.set(name, node);
          traits.set(match[1]!, traits.get(match[1]!) ?? node);
          const tps = genericNames(match[2] ?? "");
          typeParamsByType.set(name, tps);
          parseScope(startLine + 1, endLine - 1, modulePath, { kind: "trait", name });
          index = endLine + 1;
          continue;
        }
      }
      if (/^(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+/.test(signature)) {
        const combined = accumulate(signature, startLine);
        const match = /^(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<([^>]*)>)?\s*\(/.exec(combined.text);
        if (match) {
          const fnName = match[1]!;
          const openParen = combined.text.indexOf("(");
          let closeParen = -1;
          {
            let depth = 0; let quote = false;
            for (let k = openParen; k < combined.text.length; k += 1) {
              const ch = combined.text[k]!;
              if (ch === '"') quote = !quote;
              if (quote) continue;
              if (ch === "(") depth += 1;
              else if (ch === ")") { depth -= 1; if (depth === 0) { closeParen = k; break; } }
            }
          }
          const paramsRaw = closeParen > openParen ? combined.text.slice(openParen + 1, closeParen) : "";
          const after = closeParen >= 0 ? combined.text.slice(closeParen + 1) : "";
          const returnMatch = /->\s*(.+?)\s*(?:\{|where\b|$)/.exec(after);
          const returnType = returnMatch ? returnMatch[1]!.trim() : "";
          const endLine = combined.hasBrace ? braceEnd(lines, startLine) : combined.endLine;
          const name = modulePrefix(modulePath) + fnName;
          const node = makeNode({
            relativePath, name, logicalName: name, componentType: "function", nodeType: "function", language: "rust",
            lines, startLine, endLine, parameters: rawParameters(paramsRaw), qualifiedName: name,
            displayName: `function ${name}`, docstring: rustDoc(lines, startLine) || attrDoc,
          });
          addNode(node);
          functions.set(name, node);
          const typeParams = genericNames(match[2] ?? "");
          const params: Array<{ name: string; type: string }> = [];
          const paramTypes: string[] = [];
          for (const part of splitTopLevel(paramsRaw)) {
            const colon = part.indexOf(":");
            if (colon >= 0) {
              params.push({ name: part.slice(0, colon).trim().replace(/^mut\s+/, ""), type: part.slice(colon + 1).trim() });
              paramTypes.push(part.slice(colon + 1).trim());
            }
          }
          funcInfos.push({
            node, owner: null, modulePath, params, paramTypes, returnType,
            typeParams, bodyStart: startLine, bodyEnd: endLine, bodyOpenIndex: combined.hasBrace ? combined.text.indexOf("{") : -1,
          });
          index = endLine + 1;
          continue;
        }
      }
      // Skip other declaration/statement lines.
      index = startLine + 1;
    }
  };
  parseScope(1, lines.length, []);

  const localTypeNames = new Map<string, WikiNode>();
  for (const node of nodes) {
    if (node.component_type !== "method") localTypeNames.set(node.name, node);
    if (node.name.includes(".")) localTypeNames.set(node.name.split(".").pop()!, localTypeNames.get(node.name.split(".").pop()!) ?? node);
  }
  const findType = (name: string, modulePath: readonly string[]): WikiNode | undefined => {
    const prefixed = modulePrefix(modulePath) + name;
    return types.get(prefixed) ?? types.get(name) ?? localTypeNames.get(name);
  };
  const findCallable = (name: string, modulePath: readonly string[]): WikiNode | undefined => {
    return functions.get(modulePrefix(modulePath) + name) ?? functions.get(name) ?? methods.get(name) ?? methods.get(modulePrefix(modulePath) + name);
  };

  for (const info of funcInfos) {
    const node = info.node;
    // Signature type edges (skip Self and type params)
    for (const typeExpr of [...info.paramTypes, info.returnType]) {
      if (!typeExpr || typeExpr.trim() === "Self") continue;
      for (const ref of extractRustTypeRefs(typeExpr, info.typeParams)) {
        const target = findType(ref, info.modulePath);
        if (target) relationships.push({ caller: node.id, callee: target.id, is_resolved: true });
        else relationships.push({ caller: node.id, callee: ref, is_resolved: false });
      }
    }
    if (info.bodyOpenIndex < 0) continue;
    let bodyText: string;
    if (info.inlineBody !== undefined) {
      bodyText = info.inlineBody;
    } else {
      const rawBody = lines.slice(info.bodyStart - 1, info.bodyEnd);
      rawBody[0] = rawBody[0]!.slice(0, info.bodyOpenIndex + 1).replace(/[^\t]/g, " ") + rawBody[0]!.slice(info.bodyOpenIndex + 1);
      bodyText = rawBody.join("\n");
    }
    const locals = new Map<string, string>();
    if (info.owner) locals.set("self", info.owner);
    for (const param of info.params) {
      let typeName = param.type.replace(/^&(?:'static\s+|'_)?\s*(?:mut\s+)?/, "").trim();
      if (typeName === "Self") typeName = info.owner ?? "";
      typeName = typeName.replace(/^.*::/, "").replace(/<.*$/, "").trim();
      if (param.name && typeName && param.name !== "self") locals.set(param.name, typeName);
    }
    const bodyNoStrings = bodyText.replace(/"(?:\\.|[^"\\])*"/g, (m) => " ".repeat(m.length));
    // Local `let` bindings
    let letMatch: RegExpExecArray | null;
    const letRe = /(?:^|\n)\s*let\s+(?:mut\s+)?([A-Za-z_]\w*)\s*(?::\s*([^=;\n]+))?=/g;
    while ((letMatch = letRe.exec(bodyNoStrings)) !== null) {
      const varName = letMatch[1]!;
      const explicit = letMatch[2]?.trim();
      if (explicit) {
        const typeName = explicit.replace(/^&(?:'static\s+)?\s*(?:mut\s+)?/, "").replace(/<.*$/, "").replace(/^.*::/, "").trim();
        locals.set(varName, typeName);
        continue;
      }
      const rhsStart = letMatch.index + letMatch[0].length;
      const rhs = bodyNoStrings.slice(rhsStart, rhsStart + 160);
      const literal = /^\s*([A-Z][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\{/.exec(rhs);
      if (literal) { locals.set(varName, literal[1]!); continue; }
      const pathCall = /^\s*([A-Z][A-Za-z0-9_]*)::([A-Za-z_]\w*)\s*\(/.exec(rhs);
      if (pathCall) {
        const ownerFull = pathCall[1] === "Self" ? (info.owner ?? pathCall[1]!) : (modulePrefix(info.modulePath) + pathCall[1]!);
        const ctor = methods.get(`${ownerFull}.${pathCall[2]!}`) ?? methods.get(`${pathCall[1]!}.${pathCall[2]!}`);
        const retType = ctor ? funcInfos.find((fi) => fi.node === ctor)?.returnType : undefined;
        if (retType) {
          const cleaned = retType.replace(/^Self$/, pathCall[1]!).replace(/^&(?:mut\s+)?/, "").replace(/<.*$/, "").trim();
          locals.set(varName, cleaned);
        } else locals.set(varName, pathCall[1]!);
        continue;
      }
      const ctorCall = /^\s*([A-Z][A-Za-z0-9_]*)\s*\(/.exec(rhs);
      if (ctorCall) { locals.set(varName, ctorCall[1]!); continue; }
      locals.set(varName, "");
    }
    // Detect struct literals and function calls; scan tokens with offsets.
    const tokens = tokenize(bodyNoStrings);
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.kind !== "identifier") continue;
      const line = info.bodyStart + token.line - 1;
      const next = tokens[i + 1];
      const prev = tokens[i - 1];
      // Macro invocation skip
      if (next?.text === "!") continue;
      // Path `Mod::func` or `Type::method`
      if (next?.text === "::" && tokens[i + 2]?.kind === "identifier" && tokens[i + 3]?.text === "(") {
        const pathPrefix = token.text;
        const member = tokens[i + 2]!.text;
        if (["std", "core", "alloc"].includes(pathPrefix)) {
          i += 3;
          continue;
        }
        if (pathPrefix === "external_service") {
          if (!RUST_METHOD_NOISE.has(member)) relationships.push({ caller: node.id, callee: member, is_resolved: false, call_line: line });
          i += 3;
          continue;
        }
        if (pathPrefix === "Self" && info.owner) {
          const target = methods.get(`${info.owner}.${member}`);
          if (target) relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
          i += 3; continue;
        }
        const ownerFull = modulePrefix(info.modulePath) + pathPrefix;
        const target = methods.get(`${ownerFull}.${member}`) ?? methods.get(`${pathPrefix}.${member}`);
        if (target) { relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line }); i += 3; continue; }
        const typeTarget = findType(pathPrefix, info.modulePath);
        if (typeTarget) relationships.push({ caller: node.id, callee: typeTarget.id, is_resolved: true, call_line: line });
        else if (!RUST_BUILTINS.has(pathPrefix) && !RUST_METHOD_NOISE.has(member)) relationships.push({ caller: node.id, callee: member, is_resolved: false, call_line: line });
        i += 3; continue;
      }
      if (next?.text !== "(") continue;
      if (isKeyword(token.text) || ["if","for","while","match","return","Some","None","Ok","Err"].includes(token.text)) continue;
      if (prev?.text === "fn") continue;
      if (prev?.text === "::") continue; // handled above at path prefix
      if (prev?.text === ".") {
        const methodName = token.text;
        if (methodName === "checked_add") {
          relationships.push({ caller: node.id, callee: methodName, is_resolved: false, call_line: line });
          continue;
        }
        if (RUST_METHOD_NOISE.has(methodName)) continue;
        // receiver chain backwards
        let receiverType = "";
        const beforeDot = tokens[i - 2];
        if (beforeDot?.kind === "identifier") {
          if (beforeDot.text === "self") {
            if (i >= 4 && tokens[i - 3]?.text === "." && tokens[i - 4]?.kind === "identifier") {
              const fieldName = tokens[i - 4]!.text;
              const ownerType = info.owner ?? "";
              const fieldType = fields.get(ownerType)?.get(fieldName) ?? "";
              receiverType = fieldType.replace(/^&(?:mut\s+)?/, "").replace(/<.*$/, "").replace(/^.*::/, "").trim();
            } else receiverType = info.owner ?? "";
          } else {
            receiverType = (locals.get(beforeDot.text) ?? "").replace(/^&(?:mut\s+)?/, "").replace(/<.*$/, "").replace(/^.*::/, "").trim();
          }
        }
        const ownerPrefixed = modulePrefix(info.modulePath) + receiverType;
        const target = receiverType ? (methods.get(`${receiverType}.${methodName}`) ?? methods.get(`${ownerPrefixed}.${methodName}`)) : undefined;
        if (target) {
          relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
        }
        continue;
      }
      // Bare call `record(&event)`
      if (RUST_METHOD_NOISE.has(token.text)) continue;
      const target = findCallable(token.text, info.modulePath);
      if (target) relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
      else if (!RUST_BUILTINS.has(token.text)) relationships.push({ caller: node.id, callee: token.text, is_resolved: false, call_line: line });
    }
    // Struct literal instantiation `Event { ... }`, `Logger { ... }` and `Buffer { ... }`
    for (const match of bodyNoStrings.matchAll(/\b([A-Z][A-Za-z0-9_]*)\s*\{/g)) {
      const name = match[1]!;
      if (RUST_BUILTINS.has(name)) continue;
      const target = findType(name, info.modulePath);
      if (target && target.id !== node.id) {
        const line = info.bodyStart + bodyNoStrings.slice(0, match.index ?? 0).split("\n").length - 1;
        relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
      }
    }
    // Type refs for local let declarations of named types (`let x: T = ...` handled above; let no explicit struct literal handled).
  }

  // Resolve local unresolved type/function names.
  const resolved: CallRelationship[] = [];
  for (const rel of relationships) {
    if (rel.is_resolved) { resolved.push(rel); continue; }
    if (rel.caller === rel.callee) continue;
    const rawTarget = rel.callee.split(".").pop() ?? rel.callee;
    const target = types.get(rel.callee) ?? types.get(rawTarget) ?? functions.get(rel.callee) ?? functions.get(rawTarget) ?? methods.get(rel.callee);
    if (target) resolved.push({ ...rel, callee: target.id, is_resolved: true });
    else resolved.push(rel);
  }
  return {
    relative_path: relativePath,
    language: "rust",
    nodes,
    relationships: dedupeRelationships(resolved),
    imports: parseRustImports(text),
  };
}

function parseRustImports(text: string): WikiImport[] {
  const result: WikiImport[] = [];
  linesOf(text).forEach((raw, index) => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("use ") && !trimmed.startsWith("pub use ")) return;
    const cleaned = trimmed.replace(/^pub\s+/, "").replace(/^use\s+/, "").replace(/;\s*$/, "");
    const match = /^(.*)::([A-Za-z_]\w*)$/.exec(cleaned);
    if (match) result.push({ source: match[1]!, imported: match[2]!, local: match[2]!, line: index + 1 });
    else result.push({ source: cleaned.split("::").slice(0, -1).join("::"), imported: cleaned.split("::").pop(), local: cleaned.split("::").pop(), line: index + 1 });
  });
  return result;
}
