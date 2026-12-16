export const MERMAID_GUIDELINES = `<MERMAID_SYNTAX>
- Use simple alphanumeric node IDs. Quote flowchart node labels, keeping the shape:
  BAD: C{msg.error()?}       GOOD: C{"msg.error()?"}
  BAD: D[config[key]]        GOOD: D["config[key]"]
- In sequence messages, function calls, () {} [], commas and -- are ordinary text:
  A->>B: call process(data), config[key], {value} -- result
  A literal semicolon must be encoded as #59; (backticks do NOT escape it):
  BAD: A->>B: first; second  GOOD: A->>B: first#59; second
- Double dashes are valid inside node labels, pipe-delimited edge labels and
  sequence messages. Quote inline flowchart edge text that contains --:
  BAD: A -- start -- stop --> B  GOOD: A -- "start -- stop" --> B
  Also valid: A -->|start -- stop| B
- Fix confirmed syntax errors using the returned diagnostics. Validation
  unavailable is a warning, not a request to rewrite a diagram. If a tool repairs
  a label, use its reported saved replacement in subsequent edits.
</MERMAID_SYNTAX>`;

export interface MermaidBlock {
  /** Opening fence line, 1-based; diagram content line 1 is the following line. */
  line: number;
  /** Offset of body start (after opening fence line). */
  start: number;
  /** Offset of body end (start of closing fence line or end of content). */
  end: number;
  content: string;
  closed: boolean;
}

export interface MermaidReport {
  content: string;
  diagrams: number;
  errors: string[];
  repairs: string[];
  unavailable: string[];
}

export function mermaidBlocks(content: string): MermaidBlock[] {
  const lines = content.split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) { offsets.push(offset); offset += line.length + 1; }
  const blocks: MermaidBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const opening = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)/.exec(line.replace(/\r$/, ""));
    if (!opening) { index += 1; continue; }
    const fence = opening[1]!;
    const info = opening[2] ?? "";
    const openingLine = index + 1;
    const bodyStartOffset = offsets[index]! + line.length + 1;
    const closing = new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}\\s*$`);
    index += 1;
    let endOffset = content.length;
    while (index < lines.length) {
      if (closing.test((lines[index] ?? "").replace(/\r$/, ""))) {
        endOffset = offsets[index]!;
        index += 1;
        break;
      }
      index += 1;
    }
    const closed = index <= lines.length && endOffset < content.length || (index > 0 && index <= lines.length && lines.length > 0 && endOffset === content.length && /(?:```|~~~)\s*\r?$/.test(content));
    if (info.trim().split(/\s+/)[0] === "mermaid") {
      blocks.push({
        line: openingLine,
        start: bodyStartOffset,
        end: endOffset,
        content: content.slice(bodyStartOffset, endOffset),
        closed,
      });
    }
  }
  return blocks;
}

export function extractMermaidBlocks(content: string): Array<[number, string]> {
  return mermaidBlocks(content).map((block) => [block.line, block.content.replace(/\r?\n$/, "")]);
}

export function quoteFlowchartLabels(source: string): { source: string; changes: Array<[string, string]> } {
  if (!/^\s*(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)\b/.test(source)) return { source, changes: [] };
  const changes: Array<[string, string]> = [];
  const output: string[] = [];
  // Preserve exact line endings.
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  for (const line of lines) {
    if (/^\s*(?:%%|---|subgraph\b|end\b|class\b|classDef\b|style\b|linkStyle\b|click\b)/.test(line)
      || /\[\[|\[\(|\[\||\[\/|\[\\|\{\{|@\{/.test(line)) {
      output.push(line);
      continue;
    }
    let i = 0;
    const pieces: string[] = [];
    const firstChange = changes.length;
    let abort = false;
    while (i < line.length) {
      if (line.startsWith("%%", i)) { abort = true; break; }
      if (line[i] === "|" || line[i] === '"') {
        let end = line.indexOf(line[i]!, i + 1);
        if (end < 0) end = line.length - 1;
        pieces.push(line.slice(i, end + 1));
        i = end + 1;
        continue;
      }
      const rest = line.slice(i);
      const arrow = /^(?:-->|---|--x|--o|==>|===|-\.->|-\.-)/.exec(rest);
      if (arrow) { pieces.push(arrow[0]); i += arrow[0].length; continue; }
      const inline = /^(?:--(?![->ox])|==(?![=>])|-\.(?![-.]))/.exec(rest);
      if (inline) {
        const marker = inline[0];
        const closer = marker === "--" ? "-->" : marker === "==" ? "==>" : ".->";
        const end = line.indexOf(closer, i + marker.length);
        const label = end < 0 ? "" : line.slice(i + marker.length, end).trim();
        const quotedLabel = label.startsWith('"') && label.endsWith('"') && label.split('"').length - 1 === 2;
        if (end < 0 || (/--|==|-\./.test(label) && !quotedLabel)) { abort = true; break; }
        pieces.push(line.slice(i, end + closer.length));
        i = end + closer.length;
        continue;
      }
      if (/^[A-Za-z][A-Za-z0-9_]*(?:\(|>)/.test(rest)) { abort = true; break; }
      const node = /^[A-Za-z][A-Za-z0-9_]*([\[{])/.exec(rest);
      if (!node || (i > 0 && (/[A-Za-z0-9_]/.test(line[i - 1]!) || line[i - 1] === "@"))) {
        pieces.push(line[i]!);
        i += 1;
        continue;
      }
      const labelStart = i + node[0].length;
      const delimiter = node[1]!;
      const close = delimiter === "[" ? "]" : "}";
      let j = labelStart;
      let depth = 1;
      let quoted = false;
      while (j < line.length && line[j] !== "\r" && line[j] !== "\n") {
        const char = line[j]!;
        if (char === '"') quoted = !quoted;
        if (!quoted) {
          if (char === delimiter) depth += 1;
          else if (char === close) {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        j += 1;
      }
      if (depth !== 0) { pieces.push(line.slice(i)); break; }
      const label = line.slice(labelStart, j);
      const original = line.slice(i, j + 1);
      if (/[()\[\]{}]/.test(label) && !['"', "`", "<", ">", "|", "\\"].some((char) => label.includes(char)) && label.trim() !== "") {
        const replacement = `${line.slice(i, labelStart)}"${label}"${close}`;
        pieces.push(replacement);
        changes.push([original, replacement]);
      } else {
        pieces.push(original);
      }
      i = j + 1;
    }
    if (abort) { changes.length = firstChange; output.push(line); }
    else output.push(pieces.join(""));
  }
  return { source: output.join(""), changes };
}

function validateFlowchartBody(body: string): string | null {
  const lines = body.split("\n");
  const skip = /^\s*(?:%%|---|subgraph\b|end\b|class\b|classDef\b|style\b|linkStyle\b|click\b|direction\b)/;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]!;
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "" || skip.test(line)) continue;
    const lineNo = index + 1;
    // Lexically scan the line for node labels, pipe labels and inline edge labels.
    let i = 0;
    let arrowDepth = 0;
    while (i < line.length) {
      if (line.startsWith("%%", i)) break;
      if (line[i] === "|") {
        const end = line.indexOf("|", i + 1);
        if (end < 0) return `Diagram parse error on line ${lineNo}: got 'PIPE'`;
        const label = line.slice(i + 1, end);
        const quoted = label.startsWith('"') && label.endsWith('"');
        if (!quoted && /[()\[\]{}]/.test(label)) {
          return `Diagram parse error on line ${lineNo}: expected PIPE_LABEL_STOP, got 'PS'`;
        }
        i = end + 1;
        continue;
      }
      const rest = line.slice(i);
      const inline = /^(?:--(?![->ox])|==(?![=>])|-\.(?![-.]))/.exec(rest);
      if (inline) {
        const marker = inline[0];
        const closer = marker === "--" ? "-->" : marker === "==" ? "==>" : ".->";
        const end = line.indexOf(closer, i + marker.length);
        if (end < 0) return `Diagram parse error on line ${lineNo}: unclosed inline edge label, got 'TEXT'`;
        const label = line.slice(i + marker.length, end).trim();
        const quoted = label.startsWith('"') && label.endsWith('"') && label.split('"').length - 1 === 2;
        if (!quoted && /--|==|-\./.test(label)) return `Diagram parse error on line ${lineNo}: inline edge text contains --, got 'TEXT'`;
        i = end + closer.length;
        arrowDepth += 1;
        continue;
      }
      const arrow = /^(?:-->|---|--x|--o|==>|===|-\.->|-\.-)/.exec(rest);
      if (arrow) { i += arrow[0].length; arrowDepth += 1; continue; }
      // Compound shapes with quoted labels are accepted as blocks.
      const compound = /^[A-Za-z][A-Za-z0-9_]*(?:\(\(|\[\[|\[\(|\[\||\[\\|\{\{|@\{)/.exec(rest);
      if (compound) {
        if (compound[0].includes("[[")) {
          const start = i + compound[0].length;
          const closeIdx = line.indexOf("]]", start);
          if (closeIdx < 0) return `Diagram parse error on line ${lineNo}: unclosed compound shape, got 'SQE'`;
          const inner = line.slice(start, closeIdx);
          if (!(inner.startsWith('"') && inner.endsWith('"'))) return `Diagram parse error on line ${lineNo}: compound label must be quoted, got 'PS'`;
          i = closeIdx + 2; continue;
        }
        if (compound[0].includes("[(")) {
          const start = i + compound[0].length;
          const closeIdx = line.indexOf(")]", start);
          if (closeIdx < 0) return `Diagram parse error on line ${lineNo}: unclosed shape, got 'SQS'`;
          const inner = line.slice(start, closeIdx);
          if (!(inner.startsWith('"') && inner.endsWith('"'))) return `Diagram parse error on line ${lineNo}: label must be quoted, got 'PS'`;
          i = closeIdx + 2; continue;
        }
        if (compound[0].includes("((")) {
          const start = i + compound[0].length;
          const closeIdx = line.indexOf("))", start);
          if (closeIdx < 0) return `Diagram parse error on line ${lineNo}: unclosed shape, got 'SQS'`;
          const inner = line.slice(start, closeIdx);
          if (!(inner.startsWith('"') && inner.endsWith('"'))) return `Diagram parse error on line ${lineNo}: label must be quoted, got 'PS'`;
          i = closeIdx + 2; continue;
        }
        i += compound[0].length; continue;
      }
      const node = /^[A-Za-z][A-Za-z0-9_]*([\[{])/.exec(rest);
      if (node) {
        const start = i + node[0].length;
        const delimiter = node[1]!;
        const close = delimiter === "[" ? "]" : "}";
        let j = start;
        let depth = 1;
        let quoted = false;
        while (j < line.length) {
          const char = line[j]!;
          if (char === '"') quoted = !quoted;
          if (!quoted) {
            if (char === delimiter) depth += 1;
            else if (char === close) {
              depth -= 1;
              if (depth === 0) break;
            }
          }
          j += 1;
        }
        if (depth !== 0) return `Diagram parse error on line ${lineNo}: got 'DIAMOND_STOP'`;
        const label = line.slice(start, j);
        const isQuoted = label.startsWith('"') && label.endsWith('"') && label.length >= 2;
        if (!isQuoted) {
          if (/[()]/.test(label)) return `Diagram parse error on line ${lineNo}: expected ${delimiter === "{" ? "DIAMOND_STOP" : "SQS"}, got 'PS'`;
          if (/[\[\]{}<>]/.test(label)) return `Diagram parse error on line ${lineNo}: expected ${delimiter === "{" ? "DIAMOND_STOP" : "SQS"}, got 'PS'`;
        }
        i = j + 1;
        continue;
      }
      const roundNode = /^[A-Za-z][A-Za-z0-9_]*\(/.exec(rest);
      if (roundNode) {
        const start = i + roundNode[0].length;
        let j = start;
        let depth = 1;
        let quoted = false;
        while (j < line.length) {
          const char = line[j]!;
          if (char === '"') quoted = !quoted;
          if (!quoted) {
            if (char === "(") depth += 1;
            else if (char === ")") { depth -= 1; if (depth === 0) break; }
          }
          j += 1;
        }
        if (depth !== 0) return `Diagram parse error on line ${lineNo}: expected SQS, got 'PS'`;
        const label = line.slice(start, j);
        if (!(label.startsWith('"') && label.endsWith('"')) && /[()\[\]{}<>]/.test(label)) return `Diagram parse error on line ${lineNo}: expected SQS, got 'PS'`;
        i = j + 1; continue;
      }
      i += 1;
    }
    void arrowDepth;
  }
  return null;
}

export function validateDiagramSource(source: string): string | null {
  const body = source.replace(/\r\n/g, "\n");
  const trimmed = body.trim();
  if (trimmed === "") return "Diagram has no content";
  const types = /^\s*(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|stateDiagram-v2|erDiagram|gantt|pie|journey|mindmap|timeline|quadrantChart|gitGraph|C4\w*)/;
  if (!types.test(body)) return "No diagram type detected";
  if (/^\s*sequenceDiagram\b/m.test(body)) {
    for (const line of body.split("\n")) {
      const message = /^\s*[\w.-]+\s*->>?\s*[\w.-]+\s*:(.*)$/.exec(line);
      if (message && message[1]!.includes(";") && !message[1]!.includes("#59;")) {
        return "Parse error on line 2: literal semicolon in sequence message; encode as #59;";
      }
    }
    return null;
  }
  if (/^\s*(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)\b/.test(body)) {
    return validateFlowchartBody(body);
  }
  return null;
}

function diagramMessage(message: string, number: number, lineStart: number): string {
  const translated = message.replace(/line (\d+)/g, (_full, line: string) => `line ${lineStart + Number(line)}`);
  return `Diagram ${number}: ${translated}`;
}

export function validateMermaidContent(content: string, repair = false): MermaidReport {
  const blocks = mermaidBlocks(content);
  const report: MermaidReport = { content, diagrams: blocks.length, errors: [], repairs: [], unavailable: [] };
  if (blocks.length === 0) return report;
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  blocks.forEach((block, index) => {
    const number = index + 1;
    let error = validateDiagramSource(block.content);
    if (!block.closed) {
      report.errors.push(diagramMessage("unclosed mermaid fence", number, block.line));
      if (error) report.errors.push(diagramMessage(error, number, block.line));
      return;
    }
    if (error && repair) {
      const { source: candidate, changes } = quoteFlowchartLabels(block.content);
      if (changes.length > 0) {
        const revalidated = validateDiagramSource(candidate);
        if (revalidated === null) {
          replacements.push({ start: block.start, end: block.end, value: candidate });
          for (const [oldText, newText] of changes) report.repairs.push(`Diagram ${number} (fence line ${block.line}): ${oldText} -> ${newText}`);
          error = null;
        }
      }
    }
    if (error) report.errors.push(diagramMessage(error, number, block.line));
  });
  let result = content;
  for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end);
  }
  report.content = result;
  return report;
}

export function formatMermaidReport(report: MermaidReport, relativePath: string): string {
  const parts: string[] = [];
  if (report.errors.length > 0) {
    parts.push(`Mermaid syntax errors found in file: ${relativePath}\n${report.errors.join("\n")}`);
    parts.push(MERMAID_GUIDELINES);
  }
  if (report.unavailable.length > 0) parts.push(`Warning: Mermaid validation unavailable:\n${report.unavailable.join("\n")}`);
  if (report.repairs.length > 0) parts.push(`Mermaid labels repaired and validated:\n${report.repairs.join("\n")}`);
  if (report.errors.length === 0 && report.unavailable.length === 0) {
    parts.push(report.diagrams > 0
      ? `All mermaid diagrams in file: ${relativePath} are syntax correct`
      : "No mermaid diagrams found in the file");
  }
  return parts.join("\n");
}
