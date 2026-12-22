import { createActor } from "xstate";

import {
  type WorkspaceInput,
  workspaceMachine,
} from "../../machines/workspace";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { attachChats } from "../chat/attach";
import { loadChatIndex } from "../record-folders";

/**
 * Starts the workspace in this process, wherever it runs (main's own
 * process, or its host): its chat index read from `chatsDir`, then its
 * actor on the input `buildInput` makes once the index is read, with the
 * chats attached. Each of the two steps runs through `timeStep` under its
 * name. Throws where the actor fails to start, reported to
 * `captureException` where given (the host's start leaves the report to
 * main, which its failed answer reaches); answers the context the
 * workspace's calls are served with.
 */
export async function startWorkspaceActor({
  buildInput,
  captureException,
  chatsDir,
  timeStep = async (_name, run) => run(),
}: {
  buildInput: () => WorkspaceInput;
  captureException?: (error: unknown) => void;
  chatsDir: string;
  timeStep?: <T>(name: string, run: () => Promise<T> | T) => Promise<T>;
}): Promise<WorkspaceRPCContext> {
  // Read before the actor publishes the workspace config, which every use of
  // the chat index needs, so each one after it answers from memory.
  await timeStep("loadChatIndex", () => loadChatIndex(chatsDir));

  const actor = createActor(workspaceMachine, { input: buildInput() });
  attachChats(actor);
  await timeStep("actor.start", () => actor.start());

  const snapshot = actor.getSnapshot();
  if (snapshot.status === "error") {
    const error = new Error("Failed to create workspace actor", {
      cause: snapshot.error,
    });
    captureException?.(error);
    throw error;
  }
  return { workspaceConfig: snapshot.context.config, workspaceRef: actor };
}
