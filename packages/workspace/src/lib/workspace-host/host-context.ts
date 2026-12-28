import { type WorkspaceRPCContext } from "../../rpc/base";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";

/** What the workspace this host started answers calls with. */
type Started = Pick<
  WorkspaceRPCContext,
  "services" | "workspaceConfig" | "workspaceRef"
>;

let started: Started | undefined;

/** Keeps the workspace this host started (`boot.ts`), for the ports that serve it. */
export function setHostContext(context: Started): void {
  started = context;
}

/** The workspace this host started; throws `WorkspaceNotStartedError` before it started. */
export function hostContext(): Started {
  if (!started) {
    throw new WorkspaceNotStartedError();
  }
  return started;
}

/**
 * The context the calls a port of this host serves run with, made when the
 * port is granted, which may be before the workspace started
 * (`hasStarted`): its services, config and actor are read from `hostContext`
 * at each use, so reading any of them before the start throws
 * `WorkspaceNotStartedError`, and a call that needs none (a boot migration)
 * answers. `webContentsId` names the window a window's port serves.
 */
export function hostCallContext(webContentsId?: number): WorkspaceRPCContext {
  return {
    ...(webContentsId !== undefined && { webContentsId }),
    get hasStarted() {
      return started !== undefined;
    },
    get services() {
      return hostContext().services;
    },
    get workspaceConfig() {
      return hostContext().workspaceConfig;
    },
    get workspaceRef() {
      return hostContext().workspaceRef;
    },
  };
}
