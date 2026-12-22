import { type WorkspaceRPCContext } from "../../../../rpc/base";

/**
 * What main tells the host one way, by message type: each handler applies
 * its message to the running workspace, and main waits for nothing.
 */
export type InboxHandlers = Record<
  string,
  (message: never, context: WorkspaceRPCContext) => Promise<void> | void
>;
