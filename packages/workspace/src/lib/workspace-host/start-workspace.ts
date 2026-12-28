import { attachChats } from "../chat/attach";
import { loadChatIndex } from "../record-folders";
import { loadModelPicks } from "../settings/model-picks";
import { loadSuggestNextMessage } from "../settings/suggest-next-message";
import { Workspace } from "../workspace";
import { setWorkspaceConfig } from "../workspace-config";
import { installProcessWide } from "../process-wide";
import { keptDeletions } from "../workspace-index";
import { type WorkspacePlaces } from "../workspace-places";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { type ProcessWide, workspaceConfigOf } from "../config-of-services";

/**
 * Starts the workspace in this process on the places and services its
 * process built: its chat index read from the places' chats folder and what
 * it last knew of its own settings from the machine folder, then the places
 * installed and the config built of the same services published as the one
 * `getWorkspaceConfig()` reads, then what the whole process does alike
 * installed (`installProcessWide`), then the workspace on those services, with
 * the chats attached. The one way the workspace starts: in its host
 * (`boot.ts`), and in the evals and scripts that run it in their own
 * process. `inspect` is xstate's, for
 * a script that logs what the workspace's actors do. Throws where the
 * workspace fails to start, leaving the report to the caller; answers what
 * the workspace's calls are served with: its services, the workspace among
 * them, and the same workspace as `workspaceRef`.
 */
export async function startWorkspace(
  {
    places,
    processWide,
    ...input
  }: ConstructorParameters<typeof Workspace>[0] & {
    places: WorkspacePlaces;
    processWide: ProcessWide;
  },
  options: ConstructorParameters<typeof Workspace>[1] = {},
): Promise<
  Pick<WorkspaceRPCContext, "services" | "workspaceConfig" | "workspaceRef">
> {
  // Read before the config is published, which every use of the chat index
  // needs, so each one after it answers from memory.
  const { chatsDir, workspaceDbFile, workspaceMachineDir } = places;
  const [modelPicks, suggestNextMessage] = await Promise.all([
    loadModelPicks(places),
    loadSuggestNextMessage(workspaceMachineDir),
    loadChatIndex(chatsDir, {
      kept: workspaceDbFile && keptDeletions(workspaceDbFile),
    }),
  ]);
  const workspaceConfig = workspaceConfigOf({
    places,
    processWide,
    services: input.services,
  });
  setWorkspaceConfig(workspaceConfig);
  installProcessWide({ processWide, services: input.services });

  let workspace: Workspace;
  try {
    workspace = new Workspace(input, options);
  } catch (error) {
    throw new Error("Failed to create workspace", { cause: error });
  }
  const { services } = workspace;
  attachChats(services);
  workspace.start();
  void modelPicks.settle();
  void suggestNextMessage.settle();
  return { services, workspaceConfig, workspaceRef: workspace };
}
