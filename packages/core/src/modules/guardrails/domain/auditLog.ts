import type { GuardAuditRecord } from "./index.js";

export interface GuardAuditLog {
  append(record: GuardAuditRecord): Promise<void>;
}

export type GuardAuditLogFactory = (path: string) => GuardAuditLog;
