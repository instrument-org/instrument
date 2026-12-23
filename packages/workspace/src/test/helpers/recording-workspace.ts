import { noop } from "radashi";

import { type Workspace } from "../../lib/workspace";
import { type ChatId } from "../../schemas/chat-id";

type Asked =
  | "acquireBrowserPresence"
  | "addMessage"
  | "createSession"
  | "prepareToTrashChat"
  | "registerBrowserTarget"
  | "releaseBrowserPresence"
  | "removeChatBeingTrashed"
  | "runTurn"
  | "stopSessions";

/** One call a test's workspace was asked: its method's name and what it was given. */
export type WorkspaceCall = {
  [K in Asked]: { type: K; value: Parameters<Workspace[K]>[0] };
}[Asked];

/**
 * A stand-in for the workspace that hands each call to `onCall` and answers
 * its reads from `state`, read at each use so a test can change it, each
 * empty where it is not given.
 */
export function recordingWorkspace({
  onCall = noop,
  state = {},
}: {
  onCall?: (call: WorkspaceCall) => void;
  state?: {
    chatsBeingTrashed?: readonly ChatId[];
    /** Session actors, or stand-ins with only what the code under test reads. */
    sessionRefsByChatId?: { get: (id: ChatId) => unknown };
  };
} = {}): Workspace {
  const asked =
    <K extends Asked>(type: K) =>
    (value: Parameters<Workspace[K]>[0]) => {
      // One method's name and its argument, which TypeScript cannot pair
      // from a generic name.
      onCall({ type, value } as WorkspaceCall);
    };
  const stand = {
    acquireBrowserPresence: asked("acquireBrowserPresence"),
    addMessage: asked("addMessage"),
    get chatsBeingTrashed() {
      return state.chatsBeingTrashed ?? [];
    },
    createSession: asked("createSession"),
    prepareToTrashChat: asked("prepareToTrashChat"),
    registerBrowserTarget: asked("registerBrowserTarget"),
    releaseBrowserPresence: asked("releaseBrowserPresence"),
    removeChatBeingTrashed: asked("removeChatBeingTrashed"),
    runTurn: asked("runTurn"),
    get sessionRefsByChatId() {
      return state.sessionRefsByChatId ?? new Map();
    },
    stopSessions: asked("stopSessions"),
  };
  // `Workspace` has private fields, which no object but its own instance
  // has, so a stand-in is one only by a cast.
  return stand as unknown as Workspace;
}
