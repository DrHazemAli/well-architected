const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "i",
  "in", "into", "is", "it", "of", "on", "or", "our", "that", "the", "this",
  "to", "use", "using", "want", "we", "when", "with", "you", "your",
]);

export interface CredentialPattern {
  kind: string;
  pattern: RegExp;
}

/**
 * Known credential shapes. These are deliberately narrow: the guard denies on
 * a match, so a broad pattern would create avoidable false positives. The
 * handoff redactor applies the same list before text reaches a model.
 */
export const CREDENTIAL_PATTERNS: readonly CredentialPattern[] = [
  {
    kind: "private-key",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  { kind: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "github-token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{20,255})\b/g },
  { kind: "gitlab-token", pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "openai-key", pattern: /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "google-api-key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "npm-token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  {
    kind: "azure-storage-key",
    pattern: /\bAccountKey\s*=\s*[A-Za-z0-9+/=]{20,}/gi,
  },
  {
    kind: "connection-string-password",
    pattern: /\b(?:Password|Pwd)\s*=\s*[^;"'\s]{6,}/gi,
  },
  {
    kind: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    kind: "bearer-token",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
  },
];

export function detectCredentialKinds(text: string): string[] {
  const found = new Set<string>();
  for (const { kind, pattern } of CREDENTIAL_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags.replace("g", "") + "g");
    if (re.test(text)) found.add(kind);
  }
  return [...found].sort();
}

export function redactText(text: string): string {
  let redacted = text;
  for (const { kind, pattern } of CREDENTIAL_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags.replace("g", "") + "g");
    redacted = redacted.replace(re, `[REDACTED:${kind}]`);
  }
  return redacted;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
    .map(stem);
}

function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 3 && token.endsWith("es")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function excerpt(text: string, maxLength: number): string {
  const collapsed = collapseWhitespace(text);
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

/** Truncate on a UTF-8 byte budget without splitting a code point. */
export function truncateBytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const bytes = utf8Encoder.encode(text);
  if (bytes.length <= maxBytes) return { text, truncated: false };
  let decoded = utf8Decoder.decode(bytes.subarray(0, maxBytes));
  if (decoded.endsWith("\uFFFD")) decoded = decoded.slice(0, -1);
  return { text: decoded, truncated: true };
}

export function relativeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function formatTimestamp(date: Date): string {
  return date.toISOString();
}
