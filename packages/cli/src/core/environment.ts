import { homedir } from "node:os";
import { join } from "node:path";

export interface Environment {
  get(name: string): string | undefined;
  cwd(): string;
  home(): string;
}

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
}

export function stateHome(env: Environment): string {
  const xdg = env.get("XDG_STATE_HOME");
  return xdg !== undefined && xdg.trim() !== "" ? xdg : join(env.home(), ".local", "state");
}

export function waStateDir(env: Environment): string {
  return join(stateHome(env), "wa");
}
