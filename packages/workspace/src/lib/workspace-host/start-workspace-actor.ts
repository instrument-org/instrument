import {
  type Actor,
  type ActorOptions,
  createActor,
  type InputFrom,
} from "xstate";

import { workspaceMachine } from "../../machines/workspace";
import { attachChats } from "../chat/attach";
import { loadChatIndex } from "../record-folders";
import { setWorkspaceConfig } from "../workspace-config";
import { keptDeletions } from "../workspace-index";
import { type WorkspaceConfig } from "../../types";

/**
 * Starts the workspace in this process on the config its process built
 * (`workspaceConfigOf`): its chat index read from the config's chats
 * folder, then the config published as the one `getWorkspaceConfig()`
 * reads, then its actor on that config, with the chats attached. The one
 * way the workspace starts: in its host (`boot.ts`), and in the evals and
 * scripts that run it in their own process. `inspect` is xstate's, for a
 * script that logs what the actor does. Throws where the actor fails to
 * start, leaving the report to the caller; answers the context the
 * workspace's calls are served with, the actor as its `workspaceRef`.
 */
export async function startWorkspaceActor(
  input: InputFrom<typeof workspaceMachine>,
  {
    inspect,
  }: { inspect?: ActorOptions<typeof workspaceMachine>["inspect"] } = {},
): Promise<{
  workspaceConfig: WorkspaceConfig;
  workspaceRef: Actor<typeof workspaceMachine>;
}> {
  // Read before the config is published, which every use of the chat index
  // needs, so each one after it answers from memory.
  const { chatsDir, workspaceDbFile } = input.config;
  await loadChatIndex(chatsDir, {
    kept: workspaceDbFile && keptDeletions(workspaceDbFile),
  });
  setWorkspaceConfig(input.config);

  const actor = createActor(workspaceMachine, {
    input,
    ...(inspect ? { inspect } : {}),
  });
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
