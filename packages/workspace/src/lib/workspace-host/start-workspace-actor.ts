import { createActor, type InputFrom } from "xstate";

import { workspaceMachine } from "../../machines/workspace";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { attachChats } from "../chat/attach";
import { loadChatIndex } from "../record-folders";
import { setWorkspaceConfig } from "../workspace-config";

/**
 * Starts the workspace in this process, its host, on the config the host
 * built (`workspaceConfigOf`): its chat index read from the config's chats
 * folder, then the config published as the one `getWorkspaceConfig()`
 * reads, then its actor on that config, with the chats attached. Throws
 * where the actor fails to start, leaving the report to main, which the
 * start's failed answer reaches; answers the context the workspace's calls
 * are served with.
 */
export async function startWorkspaceActor(
  input: InputFrom<typeof workspaceMachine>,
): Promise<WorkspaceRPCContext> {
  // Read before the config is published, which every use of the chat index
  // needs, so each one after it answers from memory.
  await loadChatIndex(input.config.chatsDir);
  setWorkspaceConfig(input.config);

  const actor = createActor(workspaceMachine, { input });
  attachChats(actor);
  actor.start();

  const snapshot = actor.getSnapshot();
  if (snapshot.status === "error") {
    throw new Error("Failed to create workspace actor", {
      cause: snapshot.error,
    });
  }
  return { workspaceConfig: snapshot.context.config, workspaceRef: actor };
}
