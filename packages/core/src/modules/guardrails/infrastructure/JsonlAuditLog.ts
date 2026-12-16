import type { FileStore } from "../../../kernel/files.js";
import type { GuardAuditLog } from "../domain/auditLog.js";
import type { GuardAuditRecord } from "../domain/index.js";

export class JsonlAuditLog implements GuardAuditLog {
  constructor(
    private readonly files: FileStore,
    private readonly path: string,
  ) {}

  async append(record: GuardAuditRecord): Promise<void> {
    await this.files.appendText(this.path, `${JSON.stringify(record)}\n`);
  }
}
