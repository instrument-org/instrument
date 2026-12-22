import { createActor } from "xstate";

import {
  type WorkspaceInput,
  workspaceMachine,
} from "../../machines/workspace";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { attachChats } from "../chat/attach";
import { loadChatIndex } from "../record-folders";

/**
 * Starts the workspace in this process, its host: its chat index read from
 * `chatsDir`, then its actor on the input `buildInput` makes once the index
 * is read, with the chats attached. Throws where the actor fails to start,
 * leaving the report to main, which the start's failed answer reaches;
 * answers the context the workspace's calls are served with.
 */
export async function startWorkspaceActor({
  buildInput,
  chatsDir,
}: {
  buildInput: () => WorkspaceInput;
  chatsDir: string;
}): Promise<WorkspaceRPCContext> {
  // Read before the actor publishes the workspace config, which every use of
  // the chat index needs, so each one after it answers from memory.
  await loadChatIndex(chatsDir);

  const actor = createActor(workspaceMachine, { input: buildInput() });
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
