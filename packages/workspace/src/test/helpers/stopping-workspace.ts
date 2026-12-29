import { type Workspace } from "../../lib/workspace";
import { type WorkspaceServices } from "../../lib/workspace-services";
import { type ChatId } from "../../schemas/chat-id";
import { createMockServices } from "./mock-services";
import { recordingWorkspace } from "./recording-workspace";
import { createStubBrowserConfig } from "./stub-browser-config";
import { STUB_TRASH } from "./stub-trash";

/**
 * A workspace for a test of a chat going away: no session of any chat runs
 * unless `running` says one is still active, and each call is noted in
 * `sent` by its method's name.
 */
export function stoppingWorkspace({
  running,
  sent = [],
  trashing = [],
}: {
  running?: () => boolean;
  sent?: string[];
  trashing?: ChatId[];
} = {}): Workspace {
  const sessions = running
    ? [{ getSnapshot: () => ({ status: running() ? "active" : "done" }) }]
    : [];
  return recordingWorkspace({
    onCall: ({ type }) => {
      sent.push(type);
    },
    state: {
      chatsBeingTrashed: trashing,
      sessionRefsByChatId: { get: () => sessions },
    },
  });
}

/** The services deleting and removing a chat use: nothing of the chat's runs, no tab of its is open, and the Trash takes what it is given. */
export function deletingServices(
  given: Partial<WorkspaceServices> = {},
): WorkspaceServices {
  return createMockServices({
    browser: createStubBrowserConfig(),
    personData: {},
    tabHost: {},
    trash: STUB_TRASH,
    workspace: stoppingWorkspace(),
    ...given,
  });
}
