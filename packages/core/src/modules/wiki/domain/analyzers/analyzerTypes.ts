import type { CallRelationship, WikiNode } from "../types.js";

export interface WikiImport {
  source: string;
  imported?: string | undefined;
  local?: string | undefined;
  line: number;
}

export interface AnalyzedFile {
  relative_path: string;
  language: string;
  nodes: WikiNode[];
  relationships: CallRelationship[];
  imports: WikiImport[];
  leanMetadata?: unknown;
}
