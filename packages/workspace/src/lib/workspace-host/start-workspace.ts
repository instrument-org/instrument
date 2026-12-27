import { attachChats } from "../chat/attach";
import { loadChatIndex } from "../record-folders";
import { loadModelPicks } from "../settings/model-picks";
import { loadSuggestNextMessage } from "../settings/suggest-next-message";
import { Workspace } from "../workspace";
import { setWorkspaceConfig } from "../workspace-config";
import { keptDeletions } from "../workspace-index";
import { type WorkspaceConfig } from "../../types";

/**
 * Starts the workspace in this process on the config its process built
 * (`workspaceConfigOf`): its chat index read from the config's chats
 * folder and what it last knew of its own settings from the machine folder,
 * then the config published as the one `getWorkspaceConfig()`
 * reads, then the workspace on that config, with the chats attached. The
 * one way the workspace starts: in its host (`boot.ts`), and in the evals
 * and scripts that run it in their own process. `inspect` is xstate's, for
 * a script that logs what the workspace's actors do. Throws where the
 * workspace fails to start, leaving the report to the caller; answers the
 * context the workspace's calls are served with, the workspace as its
 * `workspaceRef`.
 */
export async function startWorkspace(
  input: ConstructorParameters<typeof Workspace>[0],
  options: ConstructorParameters<typeof Workspace>[1] = {},
): Promise<{
  workspaceConfig: WorkspaceConfig;
  workspaceRef: Workspace;
}> {
  // Read before the config is published, which every use of the chat index
  // needs, so each one after it answers from memory.
  const { chatsDir, workspaceDbFile, workspaceMachineDir } = input.config;
  const [modelPicks, suggestNextMessage] = await Promise.all([
    loadModelPicks(input.config),
    loadSuggestNextMessage(workspaceMachineDir),
    loadChatIndex(chatsDir, {
      kept: workspaceDbFile && keptDeletions(workspaceDbFile),
    }),
  ]);
  setWorkspaceConfig(input.config);

  let workspace: Workspace;
  try {
    workspace = new Workspace(input, options);
  } catch (error) {
    throw new Error("Failed to create workspace", { cause: error });
  }
  attachChats(workspace);
  workspace.start();
  void modelPicks.settle();
  void suggestNextMessage.settle();
  return { workspaceConfig: workspace.config, workspaceRef: workspace };
}
