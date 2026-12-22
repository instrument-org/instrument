import { type WorkspaceConfig } from "../types";

// The workspace runs on one WorkspaceConfig per process. The process that
// runs it builds the config once (`workspaceConfigOf`), publishes it here,
// and starts the workspace's actor on the same object, which the RPC calls'
// context carries too; `getWorkspaceConfig()` is a read of that object, and
// a setting that changes while the workspace runs is set on it rather than
// published as a copy. It is a module singleton rather than
// AsyncLocalStorage because Hono's per-request middleware, the shell's stdio
// listeners and xstate's spawn at init all run outside any `run` scope.
let current: undefined | WorkspaceConfig;
/** Whether the workspace's config is its host process's alone (`refuseWorkspaceConfigHere`). */
let keptInHost = false;

/**
 * Said by main where the workspace runs in its host process, which alone
 * has its config: a read here, even one asking only whether a config is
 * set, is a path that still reaches the workspace in main.
 */
export function refuseWorkspaceConfigHere(): void {
  keptInHost = true;
}

function refuseInHost(): void {
  if (keptInHost) {
    throw new Error("The workspace's config is read in its host process");
  }
}

export function getWorkspaceConfig(): WorkspaceConfig {
  refuseInHost();
  if (!current) {
    throw new Error("WorkspaceConfig has not been initialized");
  }
  return current;
}

/** True once a config is set. For callers that can supply one if it is absent. */
export function hasWorkspaceConfig(): boolean {
  refuseInHost();
  return current !== undefined;
}

export function setWorkspaceConfig(config: WorkspaceConfig): void {
  current = config;
}
