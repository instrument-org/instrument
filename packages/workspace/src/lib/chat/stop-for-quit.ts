import ms from "ms";
import { fork, sleep } from "radashi";
import { waitFor } from "xstate";

import { STOP_FAILSAFE_MS } from "../../machines/stop-deadlines";
import { type WorkspaceActorRef } from "../../machines/workspace";
import { type StopNotice } from "../../schemas/stop-notice";
import { sessionRole } from "./children";
import { videoRequestsAnswered } from "./video-jobs";
import { noteTasksInterruptedByQuit } from "./wake";

/**
 * How long a quit gives its agents to stop: past the failsafe that tears
 * down one that will not, with room for the cut-off turn it then writes.
 */
export const STOP_AGENTS_FOR_QUIT_MS = STOP_FAILSAFE_MS + ms("1 second");

const QUIT_NOTICE = { by: "app", wakesChat: false } satisfies StopNotice;

/**
 * Stops every agent at work as the app quits, the chats' own and their
 * tasks', and resolves once each has ended with what it had written so far in
 * its records. Run while everything an agent uses still works: one whose
 * browser or command went first would take that for a failure of its own and
 * go on to its next step.
 *
 * Each chat is left a note naming the tasks the quit cut off and what they
 * had running in the background, which the quit kills later and whose list
 * lives only in this process. The note starts no turn, since nothing would
 * run it: it is in the conversation for the person to see after relaunch,
 * and reaches the chat's agent with its next turn.
 *
 * A video a provider is being asked for as the app quits is waited on for as
 * long as an agent is, since its answer is what the next launch gets the
 * video by.
 */
export async function stopAgentsForQuit(
  workspaceRef: WorkspaceActorRef,
): Promise<void> {
  const { sessionRefsByChatId } = workspaceRef.getSnapshot().context;
  const alive = [...sessionRefsByChatId].flatMap(([chatId, refs]) =>
    refs.flatMap((ref) => {
      const snapshot = ref.getSnapshot();
      return snapshot.hasTag("agent.alive")
        ? [{ chatId, ref, sessionId: snapshot.context.sessionId }]
        : [];
    }),
  );
  const [tasks, chats] = fork(
    alive,
    ({ chatId, sessionId }) => sessionRole(chatId, sessionId) === "task",
  );
  const stop = (session: (typeof alive)[number]) => {
    session.ref.send({ notice: QUIT_NOTICE, reason: "quit", type: "stop" });
  };
  // The chats' own first, so none answers the news of a task it is losing.
  chats.forEach(stop);
  try {
    await noteTasksInterruptedByQuit(tasks);
  } finally {
    tasks.forEach(stop);
    await Promise.all([
      ...alive.map(({ ref }) =>
        waitFor(ref, (snapshot) => snapshot.status !== "active"),
      ),
      Promise.race([videoRequestsAnswered(), sleep(STOP_FAILSAFE_MS)]),
    ]);
  }
}
