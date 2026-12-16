import type { CallRelationship, WikiNode } from "../types.js";
import { dedupeRelationships, linesOf, makeNode } from "./common.js";
import type { AnalyzedFile } from "./analyzerTypes.js";

const LEAN_KEYWORDS = new Set([
  "def","theorem","lemma","abbrev","instance","structure","class","inductive","axiom","opaque","example",
  "namespace","section","end","mutual","open","export","import","variable","universe","attribute","set_option",
  "where","with","by","fun","let","have","show","from","do","then","else","if","match","deriving","extends",
  "private","protected","noncomputable","partial","unsafe","nonrec","scoped","local","public","meta","rec","mut",
  "in","at","using","for","return","intro","intros","rintro","cases","simp","rfl","True","False","true","false",
  "Nat","Int","Float","String","Bool","Unit","IO","List","Array","Option","Type","Sort","Prop","sorry","pure",
  "_","this","calc","suffices","next","obtain","rcases","induction","with","fun","λ","∀","∃","Σ","Π",
]);

const LEAN_CORE_TYPES = new Set([
  "Nat","Int","Float","String","Bool","Unit","IO","List","Array","Option","Type","Sort","Prop","True","False",
  "Add","HAdd","Mul","HMul","Sub","HSub","Div","HDiv","Eq","Ne","And","Or","Not","Decidable","Repr","Inhabited",
  "ToString","OfNat","OfScientific","Coe","CoeT","Prod","Sum","Subtype","Quot","Quotient","Set","Finset",
  "Vector","Char","UInt8","UInt16","UInt32","UInt64","USize","Fin","Nat.add_comm","Nat.add_zero",
]);

const LEAN_DECL_KINDS = new Set(["def","theorem","lemma","abbrev","instance","structure","class","inductive","axiom","opaque","class inductive"]);

export interface LeanMetadata {
  imports: string[];
  declarations: Array<{
    nodeId: string;
    fqn: string;
    writtenName: string;
    private: boolean;
    namespace: string;
    refs: string[];
    opens: LeanOpenEntry[];
  }>;
  components: Array<Record<string, unknown>>;
}

export interface LeanOpenEntry {
  namespace: string;
  mode: "all" | "only" | "hiding" | "renaming";
  names: string[];
  renames: Array<[string, string]>; // exposed name -> original name
}

function isSkippedLeanFile(relativePath: string): boolean {
  const parts = relativePath.replaceAll("\\", "/").split("/");
  return parts.includes(".lake") || parts.includes("lake-packages");
}

/** Blank comments and string literals with spaces while preserving UTF-8 length and newlines. */
export function maskLeanSource(source: string): string {
  const chars = [...source];
  const out: string[] = [];
  let i = 0;
  const utf8Length = (ch: string): number => {
    const cp = ch.codePointAt(0) ?? 0;
    return cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
  };
  const blank = (text: string): string => [...text]
    .map((char) => (char === "\n" ? "\n" : " ".repeat(utf8Length(char))))
    .join("");
  while (i < chars.length) {
    const ch = chars[i]!;
    if (ch === "-" && chars[i + 1] === "-") {
      let j = i;
      while (j < chars.length && chars[j] !== "\n") j += 1;
      out.push(blank(chars.slice(i, j).join("")));
      i = j;
      continue;
    }
    if (ch === "/" && chars[i + 1] === "-") {
      let depth = 1;
      let j = i + 2;
      while (j < chars.length && depth > 0) {
        if (chars[j] === "/" && chars[j + 1] === "-") { depth += 1; j += 2; continue; }
        if (chars[j] === "-" && chars[j + 1] === "/") { depth -= 1; j += 2; continue; }
        j += 1;
      }
      out.push(blank(chars.slice(i, j).join("")));
      i = j;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < chars.length) {
        if (chars[j] === "\\") { j += 2; continue; }
        if (chars[j] === '"') { j += 1; break; }
        j += 1;
      }
      out.push(blank(chars.slice(i, j).join("")));
      i = j;
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}

export function normalizeLeanReference(raw: string): string | null {
  let value = raw.trim().replace(/^@/, "");
  if (value.startsWith("_root_.")) value = value.slice("_root_.".length);
  if (value === "" || LEAN_KEYWORDS.has(value)) return null;
  // Remove `.1` projections and trailing primes/lifetime-ish suffix? keep identifiers.
  value = value.replace(/\.\d+/g, "");
  value = value.replace(/«([^»]*)»/g, "$1");
  if (value.startsWith(".") || value === "" || LEAN_KEYWORDS.has(value)) return null;
  return value;
}

export function scanLeanHeaders(source: string): { declarations: Array<{ fqn: string; kind: string; line: number }>; imports: string[] } {
  const masked = maskLeanSource(source);
  const lines = linesOf(masked);
  const imports: string[] = [];
  const declarations: Array<{ fqn: string; kind: string; line: number }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    const imp = /^(?:(?:public|meta|private)\s+)*import\s+(.+)$/.exec(trimmed);
    if (imp) { imports.push(imp[1]!.trim().split(/\s+/)[0]!); continue; }
    const decl = parseLeanDeclLine(lines[i]!);
    if (decl) declarations.push({ fqn: decl.name, kind: decl.kind, line: i + 1 });
  }
  return { declarations, imports };
}

interface ParsedDecl {
  kind: string;
  nodeType: string;
  name: string;
  private: boolean;
  modifiers: string[];
  rest: string;
}

const LEAN_MODIFIERS = "(?:private|protected|noncomputable|partial|unsafe|nonrec|scoped|local|public|meta)";
const LEAN_IDENT = "[A-Za-z_][A-Za-z0-9_'.!?]*";

function parseLeanDeclLine(line: string): ParsedDecl | null {
  // Strip attributes at line start.
  let text = line.replace(/^\s*(?:@\[[^\]\n]*\]\s*)*/, "");
  const modMatch = new RegExp(`^((?:${LEAN_MODIFIERS}\\s+)*)`).exec(text.trim());
  const modifiers = (modMatch?.[1] ?? "").trim().split(/\s+/).filter(Boolean);
  text = text.trim().slice((modMatch?.[1] ?? "").length);
  const kindMatch = /^(class\s+inductive|def|theorem|lemma|abbrev|instance|structure|class|inductive|axiom|opaque|example)\b(.*)$/.exec(text);
  if (!kindMatch) return null;
  const kind = kindMatch[1]!;
  if (kind === "example") return null;
  const rest = kindMatch[2] ?? "";
  let name = "";
  if (kind === "instance") {
    const first = /^\s*([A-Za-z_][A-Za-z0-9_'.!?]*)/.exec(rest);
    if (first && !LEAN_DECL_KINDS.has(first[1]!) && first[1] !== "where") name = first[1]!;
  } else {
    const nameMatch = new RegExp(`^\\s*(${LEAN_IDENT}(?:\\.[A-Za-z_][A-Za-z0-9_'.!?]*)*|_root_\\.${LEAN_IDENT}(?:\\.[A-Za-z_][A-Za-z0-9_'.!?]*)*)`).exec(rest);
    if (nameMatch) name = nameMatch[1]!;
  }
  if (name === "" && kind !== "instance") return null;
  let nodeType = kind;
  if (kind === "lemma") nodeType = "theorem";
  if (kind === "class inductive") nodeType = "inductive";
  return { kind, nodeType, name, private: modifiers.includes("private"), modifiers, rest };
}

function cleanDocBlock(rawLines: readonly string[], declLineIndex: number): string {
  let cursor = declLineIndex - 1;
  // Skip attribute-only lines between doc and declaration.
  while (cursor >= 0 && /^\s*@\[[^\]]*\]\s*$/.test(rawLines[cursor] ?? "")) cursor -= 1;
  if (cursor < 0) return "";
  const endLine = rawLines[cursor] ?? "";
  if (!/-\/\s*$/.test(endLine.trim())) return "";
  const collected: string[] = [endLine];
  let line = cursor;
  let foundStart = /\/--/.test(endLine) || /\/-!/.test(endLine);
  while (!foundStart && line > 0) {
    line -= 1;
    const raw = rawLines[line] ?? "";
    collected.unshift(raw);
    if (/\/--|\/-!/.test(raw)) foundStart = true;
  }
  if (!foundStart) return "";
  let joined = collected.join("\n");
  const startIdx = Math.max(joined.indexOf("/--"), joined.indexOf("/-!"));
  if (startIdx >= 0) joined = joined.slice(startIdx + 3);
  joined = joined.replace(/-\/\s*$/, "");
  return joined.split("\n").map((part) => part.replace(/^\s*\*?\s?/, "").trimEnd()).join("\n").trim();
}

function extractLeanLocals(source: string): Set<string> {
  const locals = new Set<string>();
  const addWords = (text: string): void => {
    for (const word of text.match(/[A-Za-z_][A-Za-z0-9_']*/g) ?? []) {
      if (!LEAN_KEYWORDS.has(word) && word !== "_") locals.add(word);
    }
  };
  // Parenthesized/braced/bracketed binders `(p q : Point)`, `{x : Foo}`, `[inst : Foo]`.
  for (const match of source.matchAll(/[\(\[\{]([^\(\)\[\]\{\}\n]+)[\)\]\}]/g)) {
    const body = match[1]!;
    const colon = body.search(/:(?!=)/);
    if (colon >= 0) {
      const left = body.slice(0, colon);
      // Skip tactic `simp [a, b]` bracket lists: only treat as binder if left has no commas/spaces separating names? Lean binders can `p q`; tactic lists can `Point.add, Nat.add_zero`. Require no comma.
      if (!left.includes(",") && left.trim() !== "") addWords(left);
    } else if (/^\s*[A-Za-z_][\w']*\s*:=\s*/.test(body)) {
      addWords(body.slice(0, body.indexOf(":=")));
    }
  }
  // `fun x y =>`, `λ x y =>`, `∀ x y,`, `∃ x,`, `Σ x,`, `Π x,`
  for (const match of source.matchAll(/(?:fun|λ)\s+([^=,\n]+)=>/g)) {
    const raw = match[1]!.trim();
    if (!raw.includes(":") && /^[\[{].*[\]}]$/.test(raw)) continue;
    const binders = raw.split(/\s+:/)[0]!;
    addWords(binders.replace(/[\(\)\{\}\[\]]/g, " "));
  }
  for (const match of source.matchAll(/(?:∀|∃!?|Σ|Π)\s+([^,\n]+)[,]/g)) {
    const raw = match[1]!.trim();
    if (!raw.includes(":") && /^[\[{].*[\]}]$/.test(raw)) continue;
    const binders = raw.split(/\s+:/)[0]!;
    addWords(binders.replace(/[\(\)\{\}\[\]]/g, " "));
  }
  // `let x`, `have h`, `for x in`, `intro x`, `| ctor a b =>`
  for (const match of source.matchAll(/\blet\s+(?:mut\s+|rec\s+)?([A-Za-z_][\w']*)/g)) addWords(match[1]!);
  for (const match of source.matchAll(/\bhave\s+([A-Za-z_][\w']*)\s*:/g)) addWords(match[1]!);
  for (const match of source.matchAll(/\bfor\s+([A-Za-z_][\w']*)\s+in\b/g)) addWords(match[1]!);
  for (const match of source.matchAll(/\b(?:intro|intros|rintro|rename_i|obtain|rcases)\s+([^\n:=]+)/g)) {
    addWords(match[1]!.replace(/[|⟨⟩()\[\]{}.,]/g, " "));
  }
  for (const match of source.matchAll(/^\s*\|\s*([^=\n]+?)\s*=>/gm)) {
    let pat = match[1]!.trim();
    pat = pat.replace(/^\.\w+\s*/, "");
    // Strip literals/operators and keep lowercase/underscore identifiers as locals; constructor names uppercase excluded.
    for (const word of pat.match(/\b[a-z_][\w']*\b/g) ?? []) if (word !== "_") locals.add(word);
  }
  for (const match of source.matchAll(/([A-Za-z_][\w']*)\s*←/g)) addWords(match[1]!);
  // Declaration parameters/local variables in header are covered by paren binders; don't add declaration name.
  return locals;
}

function extractLeanRefs(source: string, locals: ReadonlySet<string>, declaredName: string): string[] {
  const refs: string[] = [];
  // Strip record field labels `{ x := ... }` / `x :=`? Labels before `:=` shouldn't count; mask them.
  const cleaned = source.replace(/\b[A-Za-z_][\w']*\s*:=/g, (m) => " ".repeat(m.length));
  for (const match of cleaned.matchAll(/[A-Za-z_«][A-Za-z0-9_«»'.!?]*(?:\.[A-Za-z_0-9][A-Za-z0-9_«»'.!?]*)*/g)) {
    const rawStart = match.index ?? 0;
    // Skip reference that is part of declaration keyword/name at source start.
    let raw = match[0]!;
    // Ignore identifiers in declarations signatures like `def` keyword, tactic names.
    if (raw.startsWith(".")) raw = raw.slice(1);
    if (raw === "" || LEAN_KEYWORDS.has(raw) || LEAN_CORE_TYPES.has(raw)) continue;
    const normalized = normalizeLeanReference(raw);
    if (!normalized) continue;
    if (normalized === declaredName || normalized === declaredName.split(".").slice(1).join(".")) continue;
    const root = normalized.split(".")[0]!;
    if (locals.has(root)) continue;
    if (/^[a-z]$/.test(root) && normalized === root) continue;
    if (LEAN_CORE_TYPES.has(root)) continue;
    if (!refs.includes(normalized)) refs.push(normalized);
    void rawStart;
  }
  return refs;
}

function parseLeanOpens(text: string): LeanOpenEntry[] {
  const entries: LeanOpenEntry[] = [];
  let body = text.trim();
  if (body.startsWith("open ")) body = body.slice(5).trim();
  // Ignore `scoped` opens (do not introduce ordinary names).
  if (body.startsWith("scoped ")) return [];
  // Renaming can span multiple lines? handle inline tuples.
  let mode: LeanOpenEntry["mode"] = "all";
  const names: string[] = [];
  const renames: Array<[string, string]> = [];
  // Match names and modifiers sequentially.
  const tokens = body.split(/\s+/).filter(Boolean);
  const nsParts: string[] = [];
  for (const token of tokens) {
    if (token === "in") break;
    if (token === "hiding" || token === "renaming" || token === "(") continue;
    if (token.startsWith("(") || token.endsWith(")")) {
      const inside = token.replace(/^\(|\)$/g, "");
      if (inside) names.push(inside);
      mode = "only";
      continue;
    }
    if (/^(?:→|->)$/.test(token)) continue;
    if (token.includes("→") || token.includes("->")) {
      const [from, to] = token.replace(/"/g, "").split(/→|->/);
      if (from && to) renames.push([to.trim(), from.trim()]);
      mode = "renaming";
      continue;
    }
    if (["hiding"].includes(token)) { mode = "hiding"; continue; }
    if (token === "renaming") { mode = "renaming"; continue; }
    if (/^[A-Za-z_][\w'.]*$/.test(token)) {
      if (mode === "all") nsParts.push(token);
      else if (mode === "hiding") names.push(token);
      else if (mode === "renaming") {
        // inline renaming syntax may be separated by commas/newlines
      } else names.push(token);
      continue;
    }
    if (token.includes(",")) {
      for (const part of token.split(",").filter(Boolean)) {
        if (mode === "renaming") {
          const [from, to] = part.split(/→|->/);
          if (from && to) renames.push([to.trim(), from.trim()]);
        } else if (mode === "only") names.push(part.trim());
      }
    }
  }
  // Namespace is the nsParts before modifiers; if no separate tokens (e.g., `A (f)`) nsParts may include A.
  let namespace = nsParts.join(".");
  // If only `open A (f)` token parsing put A in nsParts; fine.
  // Renaming forms like `open A renaming f → h` tokens [A,renaming,f,→,h] need parse renames.
  const renameMatch = /renaming\s+(.+)$/.exec(body);
  if (renameMatch) {
    mode = "renaming";
    renames.length = 0;
    const rest = renameMatch[1]!.replace(/\bin\b/g, "").trim();
    for (const part of rest.split(/\s*,\s*|\n/)) {
      const arrow = /([A-Za-z_]\w*)\s*(?:→|->)\s*([A-Za-z_]\w*)/.exec(part);
      if (arrow) renames.push([arrow[2]!, arrow[1]!]);
    }
    namespace = body.slice(0, body.indexOf("renaming")).trim().split(/\s+/)[0] ?? "";
  } else if (mode === "hiding") {
    namespace = body.slice(0, body.indexOf("hiding")).trim().split(/\s+/)[0] ?? "";
    const hideText = body.slice(body.indexOf("hiding") + "hiding".length);
    names.length = 0;
    for (const word of hideText.match(/[A-Za-z_]\w*/g) ?? []) names.push(word);
  } else if (mode === "only") {
    const paren = /^([A-Za-z_][\w.]*)\s*\(([^)]*)\)/.exec(body);
    if (paren) { namespace = paren[1]!; names.length = 0; for (const word of paren[2]!.match(/[A-Za-z_]\w*/g) ?? []) names.push(word); }
  }
  if (namespace !== "") entries.push({ namespace, mode, names, renames });
  return entries;
}

interface LeanFrame {
  kind: "namespace" | "section" | "mutual";
  parts: string[];
  opensSnapshot: LeanOpenEntry[];
  variablesSnapshot: Set<string>;
}

function findLeanDeclEnd(maskedLines: readonly string[], declIndex: number, declIndent: number): number {
  let end = declIndex;
  for (let i = declIndex + 1; i < maskedLines.length; i += 1) {
    const raw = maskedLines[i]!;
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    const indent = raw.match(/^\s*/)?.[0].length ?? 0;
    // A new command at the same/less indent ends this declaration.
    if (indent <= declIndent) break;
    end = i;
  }
  return end;
}

export function analyzeLeanFile(relativePath: string, text: string): AnalyzedFile & { leanMetadata?: LeanMetadata } {
  if (isSkippedLeanFile(relativePath) || text.trim() === "") {
    return { relative_path: relativePath, language: "lean", nodes: [], relationships: [], imports: [], leanMetadata: { imports: [], declarations: [], components: [] } };
  }
  const rawLines = linesOf(text);
  const masked = maskLeanSource(text);
  const maskedLines = linesOf(masked);
  const nodes: WikiNode[] = [];
  const declarations: LeanMetadata["declarations"] = [];
  const imports: string[] = [];
  const frames: LeanFrame[] = [];
  let opens: LeanOpenEntry[] = [];
  const variables = new Set<string>();
  let pendingScopedOpens: LeanOpenEntry[] | null = null;
  let pendingAttrStart: number | null = null;
  const declStarts: number[] = [];

  const currentNamespace = (): string => frames.filter((f) => f.kind === "namespace").flatMap((f) => f.parts).join(".");
  const resetToFrame = (frame: LeanFrame): void => {
    opens = [...frame.opensSnapshot];
    variables.clear();
    for (const name of frame.variablesSnapshot) variables.add(name);
  };

  for (let index = 0; index < maskedLines.length; index += 1) {
    const maskedRaw = maskedLines[index]!;
    const maskedTrim = maskedRaw.trim();
    if (maskedTrim === "") continue;
    const lineNo = index + 1;
    const indent = maskedRaw.match(/^\s*/)?.[0].length ?? 0;
    // Attribute-only line: remember as declaration start.
    if (/^(?:@\[[^\]]*\]\s*)+$/.test(maskedTrim)) {
      if (pendingAttrStart === null) pendingAttrStart = lineNo;
      continue;
    }
    // import
    const imp = /^(?:(?:public|meta|private)\s+)*import\s+(.+)$/.exec(maskedTrim);
    if (imp) { imports.push(imp[1]!.trim().split(/\s+/)[0]!); continue; }
    // namespace
    const nsMatch = /^namespace\s+([A-Za-z_][\w'.]*)/.exec(maskedTrim);
    if (nsMatch) {
      frames.push({ kind: "namespace", parts: nsMatch[1]!.split("."), opensSnapshot: [...opens], variablesSnapshot: new Set(variables) });
      continue;
    }
    const sec = /^section(?:\s+([A-Za-z_][\w'.]*))?/.exec(maskedTrim);
    if (sec) {
      frames.push({ kind: "section", parts: sec[1] ? sec[1]!.split(".") : [], opensSnapshot: [...opens], variablesSnapshot: new Set(variables) });
      continue;
    }
    if (/^mutual\b/.test(maskedTrim)) {
      frames.push({ kind: "mutual", parts: [], opensSnapshot: [...opens], variablesSnapshot: new Set(variables) });
      continue;
    }
    const endMatch = /^end(?:\s+([A-Za-z_][\w'.]*))?\s*$/.exec(maskedTrim);
    if (endMatch) {
      const name = endMatch[1];
      if (name) {
        const wanted = name.split(".");
        const entries: Array<{ frame: LeanFrame; token: string; partIndex: number }> = [];
        for (const frame of frames) {
          if (frame.parts.length === 0) continue;
          frame.parts.forEach((part, partIndex) => entries.push({ frame, token: part, partIndex }));
        }
        const suffix = entries.slice(-wanted.length).map((entry) => entry.token);
        if (suffix.length === wanted.length && JSON.stringify(suffix) === JSON.stringify(wanted)) {
          // Rebuild frames by consuming wanted tokens from their end.
          let earliestFrame: LeanFrame | null = null;
          let needed = [...wanted];
          for (let f = frames.length - 1; f >= 0 && needed.length > 0; f -= 1) {
            const frame = frames[f]!;
            while (frame.parts.length > 0 && needed.length > 0 && frame.parts[frame.parts.length - 1] === needed[needed.length - 1]) {
              frame.parts.pop();
              needed.pop();
            }
            if (frame.parts.length === 0) {
              earliestFrame = frame;
              frames.splice(f, 1);
            }
            if (needed.length === 0) break;
          }
          if (needed.length === 0 && earliestFrame) resetToFrame(earliestFrame);
        }
      } else if (frames.length > 0) {
        const frame = frames.pop()!;
        resetToFrame(frame);
      }
      continue;
    }
    // open directive (possibly scoped `in`)
    const openLine = /^open\s+(.+)$/.exec(maskedTrim);
    if (openLine) {
      let rest = openLine[1]!.trim();
      const inIdx = rest.search(/\bin\b/);
      if (inIdx >= 0) {
        const before = rest.slice(0, inIdx).trim();
        const after = rest.slice(inIdx + 2).trim();
        const parsed = parseLeanOpens(`open ${before}`);
        pendingScopedOpens = parsed;
        if (after !== "") {
          // Inline declaration after `open ... in` is rare; skip.
        }
        continue;
      }
      opens.push(...parseLeanOpens(maskedTrim));
      continue;
    }
    // variable declarations: collect binder names as local variables
    const varLine = /^variable\b(.*)$/.exec(maskedTrim);
    if (varLine) {
      let body = varLine[1]!;
      // Multiline variable blocks: include following indented lines until a command/blank.
      let j = index + 1;
      while (j < maskedLines.length) {
        const nextRaw = maskedLines[j]!;
        if (nextRaw.trim() === "") break;
        if ((nextRaw.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
        body += ` ${nextRaw.trim()}`;
        j += 1;
      }
      const binderLocals = extractLeanLocals(body.replace(/^\s*/, "") + " ");
      for (const name of binderLocals) variables.add(name);
      // Also simple names after `variable` before ':'.
      for (const match of body.matchAll(/[\(\{\[]([^:\)\}\]]+):/g)) for (const word of match[1]!.match(/[A-Za-z_]\w*/g) ?? []) variables.add(word);
      continue;
    }
    if (/^(?:omit|include|attribute|set_option|universe|deriving|macro|syntax|notation|elab|#)\b/.test(maskedTrim) || maskedTrim.startsWith("#")) {
      continue;
    }
    // Declaration
    const decl = parseLeanDeclLine(maskedRaw);
    if (!decl) continue;
    let writtenName = decl.name;
    let isRoot = false;
    if (writtenName.startsWith("_root_.")) { isRoot = true; writtenName = writtenName.slice("_root_.".length); }
    const baseName = decl.kind === "instance" && writtenName === "" ? `instance_L${lineNo}` : writtenName;
    const namespacePath = currentNamespace();
    const fqn = isRoot ? baseName : (namespacePath !== "" ? `${namespacePath}.${baseName}` : baseName);
    const startLine = pendingAttrStart ?? lineNo;
    const endLine1 = findLeanDeclEnd(maskedLines, index, indent) + 1;
    pendingAttrStart = null;
    // Doc block (raw lines) ending before declaration/attributes.
    let doc = cleanDocBlock(rawLines, index);
    // Component type mapping
    const kw = decl.kind;
    let componentType = "function";
    let nodeType = decl.nodeType;
    if (kw === "structure") { componentType = "struct"; nodeType = "structure"; }
    else if (kw === "class") { componentType = "interface"; nodeType = "class"; }
    else if (kw === "class inductive") { componentType = "class"; nodeType = "inductive"; }
    else if (kw === "inductive") { componentType = "class"; nodeType = "inductive"; }
    else if (kw === "instance") { componentType = "function"; nodeType = "instance"; }
    const sourceMasked = maskedLines.slice(startLine - 1, endLine1).join("\n");
    // Locals: binder locals from declaration source + active variable names + pattern locals; suppress resolution.
    const locals = extractLeanLocals(sourceMasked);
    for (const variableName of variables) locals.add(variableName);
    // Remove declaration's own name words from locals if binder extraction mistakenly added? remove name root? Keep types.
    const refs = extractLeanRefs(sourceMasked, locals, baseName);
    const node = makeNode({
      relativePath,
      name: fqn,
      logicalName: fqn,
      componentType,
      nodeType,
      language: "lean",
      lines: rawLines,
      startLine,
      endLine: endLine1,
      docstring: doc,
      qualifiedName: fqn,
      displayName: `${nodeType} ${fqn}`,
    });
    // lean source_code should include attributes/source lines; makeNode lines raw works from startLine to endLine.
    nodes.push(node);
    const activeOpens = [...opens, ...(pendingScopedOpens ?? [])];
    pendingScopedOpens = null;
    declarations.push({ nodeId: node.id, fqn, writtenName: baseName, private: decl.private, namespace: namespacePath, refs, opens: activeOpens });
    declStarts.push(startLine);
  }
  const metadata: LeanMetadata = { imports, declarations, components: [] };
  return { relative_path: relativePath, language: "lean", nodes, relationships: [], imports: imports.map((source, index) => ({ source, line: index + 1 })), leanMetadata: metadata };
}

export interface LeanGlobalResolution {
  relationships: CallRelationship[];
}

export function resolveLeanGlobally(
  analyzed: readonly AnalyzedFile[],
  allNodes: readonly WikiNode[],
  projectFiles: readonly { relative_path: string; content: string }[],
): LeanGlobalResolution {
  const leanUnits = analyzed.filter((unit) => unit.language === "lean") as Array<AnalyzedFile & { leanMetadata?: LeanMetadata }>;
  if (leanUnits.length === 0) return { relationships: [] };
  const nodeById = new Map(allNodes.filter((node) => node.language === "lean").map((node) => [node.id, node]));
  const fileContents = new Map<string, string>();
  for (const file of projectFiles) fileContents.set(file.relative_path, file.content);
  for (const unit of leanUnits) if (!fileContents.has(unit.relative_path)) fileContents.set(unit.relative_path, "");
  const moduleToFiles = new Map<string, string[]>();
  for (const unit of leanUnits) {
    const withoutExt = unit.relative_path.replace(/\.lean$/, "");
    const candidates = [withoutExt];
    if (withoutExt.startsWith("src/")) candidates.push(withoutExt.slice(4));
    const nested = withoutExt.indexOf("/src/");
    if (nested >= 0) candidates.push(withoutExt.slice(nested + 5));
    for (const mod of candidates) {
      const key = mod.replaceAll("/", ".");
      const list = moduleToFiles.get(key) ?? [];
      list.push(unit.relative_path);
      moduleToFiles.set(key, list);
    }
  }
  const importsByFile = new Map<string, string[]>();
  for (const unit of leanUnits) importsByFile.set(unit.relative_path, unit.leanMetadata?.imports ?? []);
  const visibleClosure = (file: string): Set<string> => {
    const result = new Set<string>([file]);
    const stack = [file];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const imported of importsByFile.get(current) ?? []) {
        const targets = moduleToFiles.get(imported) ?? moduleToFiles.get(imported.replace(/^.*\./, "")) ?? [];
        for (const target of targets) {
          if (!result.has(target)) { result.add(target); stack.push(target); }
        }
      }
    }
    return result;
  };
  const declsByFqn = new Map<string, Array<{ node: WikiNode; file: string; private: boolean; decl: LeanMetadata["declarations"][number] }>>();
  for (const unit of leanUnits) {
    for (const decl of unit.leanMetadata?.declarations ?? []) {
      const node = nodeById.get(decl.nodeId);
      if (!node) continue;
      const list = declsByFqn.get(decl.fqn) ?? [];
      list.push({ node, file: unit.relative_path, private: decl.private, decl });
      declsByFqn.set(decl.fqn, list);
    }
  }
  const typeNodesByFqn = new Map<string, WikiNode>();
  for (const [fqn, list] of declsByFqn) {
    for (const item of list) {
      if (["structure", "inductive", "class"].includes(item.node.node_type ?? "")) typeNodesByFqn.set(fqn, item.node);
    }
  }
  const relationships: CallRelationship[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (caller: string, target: WikiNode | null): void => {
    if (!target || target.id === caller) return;
    const key = `${caller}\u0000${target.id}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    relationships.push({ caller, callee: target.id, is_resolved: true });
  };
  for (const unit of leanUnits) {
    const visibleFiles = visibleClosure(unit.relative_path);
    const lookupFqn = (fqn: string, callerFile: string): WikiNode | null => {
      const list = declsByFqn.get(fqn);
      if (!list) return null;
      const visible = list.filter((item) => {
        if (item.file === callerFile) return true;
        if (item.private) return false;
        return visibleFiles.has(item.file);
      });
      if (visible.length === 1) return visible[0]!.node;
      if (visible.length > 1) {
        // Duplicate FQNs in different imported files are ambiguous.
        const ids = new Set(visible.map((item) => item.node.id));
        if (ids.size === 1) return visible[0]!.node;
        return null;
      }
      return null;
    };
    const resolveReference = (ref: string, decl: LeanMetadata["declarations"][number], callerFile: string): WikiNode | null => {
      if (ref.startsWith("_root_.")) {
        const clean = ref.slice("_root_.".length);
        return lookupFqn(clean, callerFile) ?? typePrefixFallback(clean);
      }
      const nsParts = decl.namespace ? decl.namespace.split(".") : [];
      const namespaceCandidates: string[] = [];
      for (let i = nsParts.length; i > 0; i -= 1) namespaceCandidates.push(`${nsParts.slice(0, i).join(".")}.${ref}`);
      namespaceCandidates.push(ref);
      // 1) Namespace chain exact
      for (const candidate of namespaceCandidates) {
        const found = lookupFqn(candidate, callerFile);
        if (found) return found;
      }
      // 2) Open exposures exact
      const exposedCandidates: string[] = [];
      const addOpenCandidate = (basePrefix: string, suffix: string): void => {
        const variants = new Set<string>([`${basePrefix}.${suffix}`]);
        if (decl.namespace) variants.add(`${decl.namespace}.${basePrefix}.${suffix}`);
        if (basePrefix.startsWith(`${decl.namespace}.`)) variants.add(`${basePrefix.slice(decl.namespace.length + 1)}.${suffix}`);
        for (const candidate of variants) exposedCandidates.push(candidate);
      };
      for (const entry of decl.opens) {
        const prefix = entry.namespace;
        if (!prefix) continue;
        if (entry.mode === "renaming") {
          const parts = ref.split(".");
          const mapped = entry.renames.find(([exposed]) => exposed === parts[0]);
          if (mapped) addOpenCandidate(prefix, `${mapped[1]}${parts.length > 1 ? `.${parts.slice(1).join(".")}` : ""}`);
          continue;
        }
        if (entry.mode === "only") {
          const first = ref.split(".")[0]!;
          if (!entry.names.includes(first)) continue;
          addOpenCandidate(prefix, ref);
          continue;
        }
        if (entry.mode === "hiding") {
          const first = ref.split(".")[0]!;
          if (entry.names.includes(first)) continue;
          addOpenCandidate(prefix, ref);
          continue;
        }
        addOpenCandidate(prefix, ref);
      }
      const openMatches = [...new Set(exposedCandidates.map((candidate) => lookupFqn(candidate, callerFile)?.id ?? "").filter((id) => id !== ""))];
      if (openMatches.length === 1) return nodeById.get(openMatches[0]!) ?? null;
      if (openMatches.length > 1) return null;
      // 3) prefix fallback: try longest prefix of dotted reference resolving to a type or value
      const parts = ref.split(".");
      for (let i = parts.length - 1; i >= 1; i -= 1) {
        const head = parts.slice(0, i).join(".");
        const found = resolveSimple(head, decl, callerFile);
        if (found) return found;
      }
      return typePrefixFallback(ref);

      function typePrefixFallback(text: string): WikiNode | null {
        const segments = text.split(".");
        for (let i = segments.length - 1; i >= 1; i -= 1) {
          const head = segments.slice(0, i).join(".");
          const candidates = [`${decl.namespace ? `${decl.namespace}.` : ""}${head}`, head];
          for (const candidate of candidates) {
            const found = lookupFqn(candidate, callerFile);
            if (found && ["structure", "inductive", "class"].includes(found.node_type ?? "")) return found;
          }
        }
        return null;
      }
      function resolveSimple(head: string, declaration: LeanMetadata["declarations"][number], caller: string): WikiNode | null {
        const headParts = declaration.namespace ? declaration.namespace.split(".") : [];
        for (let i = headParts.length; i > 0; i -= 1) {
          const found = lookupFqn(`${headParts.slice(0, i).join(".")}.${head}`, caller);
          if (found) return found;
        }
        const rootFound = lookupFqn(head, caller);
        if (rootFound) return rootFound;
        const matches: string[] = [];
        for (const entry of declaration.opens) {
          const first = head.split(".")[0]!;
          if (entry.mode === "only" && !entry.names.includes(head)) continue;
          if (entry.mode === "hiding" && entry.names.includes(head)) continue;
          if (entry.mode === "renaming") {
            const mapped = entry.renames.find(([exposed]) => exposed === first);
            if (!mapped) continue;
            const candidate = `${entry.namespace}.${mapped[1]}${head.includes(".") ? head.slice(head.indexOf(".")) : ""}`;
            const found = lookupFqn(candidate, caller);
            if (found) matches.push(found.id);
            continue;
          }
          const found = lookupFqn(`${entry.namespace}.${head}`, caller);
          if (found) matches.push(found.id);
        }
        const unique = [...new Set(matches)];
        return unique.length === 1 ? nodeById.get(unique[0]!) ?? null : null;
      }
    };
    for (const decl of unit.leanMetadata?.declarations ?? []) {
      const caller = nodeById.get(decl.nodeId);
      if (!caller) continue;
      for (const raw of decl.refs) {
        const ref = normalizeLeanReference(raw);
        if (!ref) continue;
        const target = resolveReference(ref, decl, unit.relative_path);
        if (target) addEdge(caller.id, target);
      }
    }
  }
  return { relationships: dedupeRelationships(relationships) };
}
