import { type WorkspaceRPCContext } from "../../rpc/base";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";

let started: WorkspaceRPCContext | undefined;

/** Keeps the workspace this host started (`boot.ts`), for the ports that serve it. */
export function setHostContext(context: WorkspaceRPCContext): void {
  started = context;
}

/** The workspace this host started; throws `WorkspaceNotStartedError` before it started. */
export function hostContext(): WorkspaceRPCContext {
  if (!started) {
    throw new WorkspaceNotStartedError();
  }
  return started;
}

/**
 * The context the calls a port of this host serves run with, made when the
 * port is granted, which may be before the workspace started: its config
 * and actor are read from `hostContext` at each use, so reading either
 * before the start throws `WorkspaceNotStartedError`, and a call that needs
 * neither (a boot migration) answers. `webContentsId` names the window a
 * window's port serves.
 */
export function hostCallContext(webContentsId?: number): WorkspaceRPCContext {
  return {
    ...(webContentsId !== undefined && { webContentsId }),
    get workspaceConfig() {
      return hostContext().workspaceConfig;
    },
    get workspaceRef() {
      return hostContext().workspaceRef;
    },
  };
}
