import { homedir } from "node:os";

import type { Environment } from "../kernel/environment.js";

export class ProcessEnvironment implements Environment {
  get(name: string): string | undefined {
    return process.env[name];
  }

  cwd(): string {
    return process.cwd();
  }

  home(): string {
    return homedir();
  }

  platform(): string {
    return process.platform;
  }
}
