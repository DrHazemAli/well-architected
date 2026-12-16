import { sha256Hex } from "../../../kernel/hash.js";
import type { ChangeRecord, GraphDiff, WikiNode } from "./types.js";
import type { UpdateOptions } from "./types.js";

export const DIFF_TRUNCATED_MARKER = "... [diff truncated] ...";
export const CHANGE_CLASSES = ["added", "deleted", "interface", "body", "edge", "renamed"] as const;

export function normalizeBody(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function documentedSource(node: WikiNode): string {
  const source = node.source_code ?? "";
  const doc = (node.docstring ?? "").trim();
  if (doc === "" || source.includes(doc)) return source;
  return `${doc}\n${source}`;
}

export function bodyHash(node: WikiNode): string {
  return sha256Hex(normalizeBody(documentedSource(node)));
}

export function signatureOf(node: WikiNode): { name: string; parameters: string[]; base_classes: string[] } {
  return {
    name: node.name,
    parameters: [...(node.parameters ?? [])],
    base_classes: [...(node.base_classes ?? [])],
  };
}

export function bodySimilarity(a: string, b: string): number {
  const tokensA = a.match(/\w+|[^\w\s]/g) ?? [];
  const tokensB = b.match(/\w+|[^\w\s]/g) ?? [];
  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const token of tokensA) counts.set(token, (counts.get(token) ?? 0) + 1);
  let same = 0;
  for (const token of tokensB) {
    const count = counts.get(token) ?? 0;
    if (count > 0) { same += 1; counts.set(token, count - 1); }
  }
  return (2 * same) / (tokensA.length + tokensB.length);
}

export function truncateToTokens(text: string, maxTokens: number): string {
  const maxChars = Math.max(80, maxTokens * 4);
  if (text.length <= maxChars) return text;
  const head = Math.floor((maxChars - DIFF_TRUNCATED_MARKER.length) / 2);
  return `${text.slice(0, head)}\n${DIFF_TRUNCATED_MARKER}\n${text.slice(text.length - head)}`;
}

function unifiedDiff(oldText: string, newText: string, label: string): string {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const lines = [`--- a/${label}`, `+++ b/${label}`];
  const max = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < max; i += 1) {
    if (oldLines[i] === newLines[i]) continue;
    if (oldLines[i] !== undefined) lines.push(`-${oldLines[i]}`);
    if (newLines[i] !== undefined) lines.push(`+${newLines[i]}`);
  }
  return lines.join("\n");
}

export function diffGraphs(
  oldGraph: Readonly<Record<string, WikiNode>>,
  newGraph: Readonly<Record<string, WikiNode>>,
  options: Pick<UpdateOptions, "tau_ren" | "max_diff_tokens"> = { tau_ren: 0.95, max_diff_tokens: 8000 },
): GraphDiff {
  const oldIds = new Set(Object.keys(oldGraph));
  const newIds = new Set(Object.keys(newGraph));
  const added = new Set([...newIds].filter((id) => !oldIds.has(id)));
  const deleted = new Set([...oldIds].filter((id) => !newIds.has(id)));
  const interfaceSet = new Set<string>();
  const body = new Set<string>();
  const edge = new Set<string>();
  const renamed: Record<string, string> = {};
  const records: Record<string, ChangeRecord> = {};
  for (const id of [...newIds].filter((value) => oldIds.has(value)).sort()) {
    const oldNode = oldGraph[id]!;
    const newNode = newGraph[id]!;
    const oldSig = signatureOf(oldNode);
    const newSig = signatureOf(newNode);
    const sigChanged = JSON.stringify(oldSig) !== JSON.stringify(newSig);
    const oldHash = bodyHash(oldNode);
    const newHash = bodyHash(newNode);
    const oldDeps = new Set(oldNode.depends_on);
    const newDeps = new Set(newNode.depends_on);
    const edgesAdded = [...newDeps].filter((dep) => !oldDeps.has(dep)).sort();
    const edgesRemoved = [...oldDeps].filter((dep) => !newDeps.has(dep)).sort();
    if (!sigChanged && oldHash === newHash && edgesAdded.length === 0 && edgesRemoved.length === 0) continue;
    const changeClass = sigChanged ? "interface" : oldHash !== newHash ? "body" : "edge";
    if (changeClass === "interface") interfaceSet.add(id);
    else if (changeClass === "body") body.add(id);
    else edge.add(id);
    records[id] = {
      component_id: id,
      change_class: changeClass,
      old_id: id,
      new_id: id,
      relative_path: newNode.relative_path,
      component_type: newNode.component_type,
      old_signature: oldSig,
      new_signature: newSig,
      diff: oldHash !== newHash ? truncateToTokens(unifiedDiff(documentedSource(oldNode), documentedSource(newNode), id), options.max_diff_tokens) : "",
      similarity: null,
      signature_changed: sigChanged,
      edges_added: edgesAdded,
      edges_removed: edgesRemoved,
    };
  }
  // Rename pairing: same component type, non-empty body, similarity >= tau_ren.
  const deletedIds = [...deleted].sort();
  const addedIds = [...added].sort();
  const pairedDeleted = new Set<string>();
  const pairedAdded = new Set<string>();
  const candidates: Array<{ oldId: string; newId: string; similarity: number }> = [];
  for (const oldId of deletedIds) {
    const oldNode = oldGraph[oldId]!;
    const oldText = documentedSource(oldNode);
    if (normalizeBody(oldText) === "") continue;
    for (const newId of addedIds) {
      const newNode = newGraph[newId]!;
      if (oldNode.component_type !== newNode.component_type) continue;
      const newText = documentedSource(newNode);
      if (normalizeBody(newText) === "") continue;
      const lengthRatio = Math.min(oldText.length, newText.length) / Math.max(oldText.length, newText.length);
      if (lengthRatio < options.tau_ren * 0.9) continue;
      const similarity = bodySimilarity(oldText, newText);
      if (similarity >= options.tau_ren) candidates.push({ oldId, newId, similarity });
    }
  }
  candidates.sort((a, b) => b.similarity - a.similarity || a.oldId.localeCompare(b.oldId) || a.newId.localeCompare(b.newId));
  for (const candidate of candidates) {
    if (pairedDeleted.has(candidate.oldId) || pairedAdded.has(candidate.newId)) continue;
    pairedDeleted.add(candidate.oldId);
    pairedAdded.add(candidate.newId);
    renamed[candidate.oldId] = candidate.newId;
    deleted.delete(candidate.oldId);
    added.delete(candidate.newId);
    const oldNode = oldGraph[candidate.oldId]!;
    const newNode = newGraph[candidate.newId]!;
    const oldHash = bodyHash(oldNode);
    const newHash = bodyHash(newNode);
    const sigChanged = JSON.stringify(signatureOf(oldNode)) !== JSON.stringify(signatureOf(newNode));
    if (sigChanged) interfaceSet.add(candidate.newId);
    records[candidate.newId] = {
      component_id: candidate.newId,
      change_class: "renamed",
      old_id: candidate.oldId,
      new_id: candidate.newId,
      relative_path: newNode.relative_path,
      component_type: newNode.component_type,
      old_signature: signatureOf(oldNode),
      new_signature: signatureOf(newNode),
      diff: oldHash !== newHash ? truncateToTokens(unifiedDiff(documentedSource(oldNode), documentedSource(newNode), candidate.newId), options.max_diff_tokens) : "",
      similarity: Math.round(candidate.similarity * 10_000) / 10_000,
      signature_changed: sigChanged,
      edges_added: newNode.depends_on.filter((dep) => !oldNode.depends_on.includes(dep)).sort(),
      edges_removed: oldNode.depends_on.filter((dep) => !newNode.depends_on.includes(dep)).sort(),
    };
  }
  for (const id of [...added].sort()) {
    const node = newGraph[id]!;
    added.add(id);
    records[id] = {
      component_id: id,
      change_class: "added",
      old_id: null,
      new_id: id,
      relative_path: node.relative_path,
      component_type: node.component_type,
      new_signature: signatureOf(node),
      diff: truncateToTokens(unifiedDiff("", documentedSource(node), id), options.max_diff_tokens),
      similarity: null,
      signature_changed: false,
      edges_added: [...node.depends_on].sort(),
      edges_removed: [],
    };
  }
  for (const id of [...deleted].sort()) {
    const node = oldGraph[id]!;
    records[id] = {
      component_id: id,
      change_class: "deleted",
      old_id: id,
      new_id: null,
      relative_path: node.relative_path,
      component_type: node.component_type,
      old_signature: signatureOf(node),
      diff: truncateToTokens(unifiedDiff(documentedSource(node), "", id), options.max_diff_tokens),
      similarity: null,
      signature_changed: false,
      edges_added: [],
      edges_removed: [...node.depends_on].sort(),
    };
  }
  return {
    added: [...added].sort(),
    deleted: [...deleted].sort(),
    interface: [...interfaceSet].sort(),
    body: [...body].sort(),
    edge: [...edge].sort(),
    renamed,
    records,
  };
}

export function diffCounts(diff: GraphDiff): Record<string, number> {
  return {
    added: diff.added.length,
    deleted: diff.deleted.length,
    interface: diff.interface.length,
    body: diff.body.length,
    edge: diff.edge.length,
    renamed: Object.keys(diff.renamed).length,
  };
}

export function diffChangedIds(diff: GraphDiff): string[] {
  return [...new Set([...diff.added, ...diff.deleted, ...diff.interface, ...diff.body, ...diff.edge, ...Object.values(diff.renamed)])].sort();
}
