import { isWorkspaceUp, onWorkspaceUpChange } from "@/client/rpc/client";
import { useSyncExternalStore } from "react";

/**
 * Whether a run of the workspace's process answers this page now. A control
 * that saves there is disabled meanwhile, since a call made then waits for
 * the next run.
 */
export function useIsWorkspaceUp(): boolean {
  return useSyncExternalStore(onWorkspaceUpChange, isWorkspaceUp);
}
