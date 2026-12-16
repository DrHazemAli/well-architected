import { joinPath } from "../kernel/paths.js";

import type { Environment } from "../kernel/environment.js";
export type { Environment } from "../kernel/environment.js";

export function configHome(env: Environment): string {
  const xdg = env.get("XDG_CONFIG_HOME");
  return xdg !== undefined && xdg.trim() !== "" ? xdg : joinPath(env.home(), ".config");
}

export function waConfigDir(env: Environment): string {
  return joinPath(configHome(env), "wa");
}

export function stateHome(env: Environment): string {
  const xdg = env.get("XDG_STATE_HOME");
  return xdg !== undefined && xdg.trim() !== "" ? xdg : joinPath(env.home(), ".local", "state");
}

export function waStateDir(env: Environment): string {
  return joinPath(stateHome(env), "wa");
}
