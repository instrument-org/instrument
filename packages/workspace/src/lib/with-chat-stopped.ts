import ms from "ms";

import { type ChatId } from "../schemas/chat-id";
import { keepAnswersOf } from "./actions/read";
import { closeAgentBrowserSessionsForSessions } from "./agent-browser-cleanup";
import { killChatBackgroundProcesses } from "./background-processes";
import { listChildTasks } from "./chat/children";
import { STOP_FAILSAFE_MS } from "./chat/stop-failsafe";
import { closeChatTabs, type SeenTabsOptions } from "./chat/tab-cap";
import { sessionOfChat } from "./record-folders";
import { report } from "./reporter";
import { forgetSessions } from "./tab-activity";
import { type Workspace } from "./workspace";

/**
 * How long a chat going away waits for its sessions to end once told to
 * stop: past the failsafe that tears down an agent that will not, with room
 * for the cut-off turn it then writes.
 */
const SESSIONS_END_MS = STOP_FAILSAFE_MS + ms("3 seconds");

/** How often it looks whether the chat's sessions have ended. */
const SESSIONS_POLL_MS = 50;

/** What a chat's work is stopped through. */
export type StoppingServices = Omit<SeenTabsOptions, "chatId"> & {
  workspace: Workspace;
};

/**
 * Runs `act` on a chat that is going away, once nothing of it works any more.
 * Every agent of the chat's, its tasks' included, is stopped and refused new
 * messages until `act` is done, so nothing it does meanwhile starts a task
 * that would be missed. What any of them left running is killed, the tabs
 * they opened are closed, and the answers given in the chat are kept in the
 * action log. None of that failing keeps `act` from running: it is reported.
 */
export async function withChatStopped<T>(
  { browser, id, tabHost, workspace }: StoppingServices & { id: ChatId },
  act: () => Promise<T>,
): Promise<T> {
  workspace.prepareToTrashChat(id);
  try {
    // Background processes outlive the turn that started them, so the chat
    // going away is what ends them: an orphaned dev server would go on
    // writing into its folder and holding its port. Awaited rather than
    // raced, because it is already bounded. A process that will not confirm
    // it stopped is still recorded rather than thrown, so it cannot make the
    // chat undeletable.
    await killChatBackgroundProcesses(id).catch((error: unknown) => {
      report(error);
    });
    // A stopped session still writes how its turn ended and lets go of
    // what its commands had open, so `act` waits until every session has
    // ended. One that has not by the deadline is past its own failsafe.
    await sessionsEnded(workspace, id);
    // Every session's agent-browser daemons, read while the chat is there.
    const sessions = [
      sessionOfChat(id),
      ...(await listChildTasks(id)).map((task) => task.id),
    ].filter((session) => session !== undefined);
    await closeAgentBrowserSessionsForSessions(sessions).catch(
      (error: unknown) => {
        report(error);
      },
    );
    // And every tab its agents opened, the ones the person used too, since
    // the chat they belong to is going.
    await closeChatTabs({
      browser,
      chatId: id,
      tabHost,
      trashed: true,
    }).done.catch((error: unknown) => {
      report(error);
    });
    forgetSessions(sessions);
    // What it was allowed and refused stays in History, whose log takes it
    // while the chat still has a title to say.
    await keepAnswersOf([id]).catch((error: unknown) => {
      report(error);
    });
    return await act();
  } finally {
    workspace.removeChatBeingTrashed(id);
  }
}

/**
 * Resolves once no session of the chat is still running, or at the
 * deadline. A session that has ended drops out of the chat's refs, and one
 * on its way out reports itself no longer active.
 */
async function sessionsEnded(workspace: Workspace, id: ChatId) {
  const deadline = Date.now() + SESSIONS_END_MS;
  const running = () =>
    (workspace.sessionRefsByChatId.get(id) ?? []).some(
      (ref) => ref.getSnapshot().status === "active",
    );
  while (running() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, SESSIONS_POLL_MS));
  }
}
