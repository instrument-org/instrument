import { type WorkspaceConfig } from "../types";

// The workspace runs a single WorkspaceConfig per process (constructed once when
// the workspace machine boots and living for the whole app lifetime). Rather
// than threading it through every ChatId/function, we hold it here as a
// module singleton and read it via `getWorkspaceConfig()`. See the
// `refactor/task-rename-foundation` plan for why this is preferred over
// AsyncLocalStorage (Hono per-request middleware, spawn-runtime stdio
// listeners, and XState spawn-at-init all run outside any `als.run` scope).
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
