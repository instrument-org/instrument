import ms from "ms";
import { askedAppNames } from "../apps/app-title";
import { max, sort, unique } from "radashi";

import { INTERRUPTED_TOOL_CALL_ERROR_TEXT } from "../../constants";
import { publisher } from "../../rpc/publisher";
import { ChatWrites } from "../chat-writes";
import { type Ask } from "../../schemas/chat-state";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StopNotice, type Stopper } from "../../schemas/stop-notice";
import { StoreId } from "../../schemas/store-id";
import { pageOfTab, tabsActedInBy } from "../tab-activity";
import {
  agentPathOfFileUrl,
  agentSpellingOfFileUrls,
  isLocalAddress,
} from "../local-page-address";
import { filesNamedIn } from "../parse-files-block";
import { needsNamedIn, withoutNeedsFences } from "../parse-needs-block";
import {
  chatPageTabs,
  type ChatTabsOptions,
  pageTabNamed,
} from "./chat-page-tabs";
import { type BrowserConfig } from "../../types";
import { openAsksOf } from "./open-asks";
import { otherDeviceUsesWorkspace } from "../computers";
import { takeRoleRefusals } from "../capabilities/role-refusals";
import { getChatState } from "../chat-record";
import {
  chatDir,
  chatIds,
  chatLoggedSince,
  resolveChat,
  sessionOfChat,
} from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { type TurnOutcome } from "../records/recorded-turns";
import { shellPath } from "../workspace-fs-layout";
import { sessionLayout } from "../session-layout";
import { ChatReads } from "../chat-reads";
import { getUsageSummary } from "../usage-summary";
import { getCurrentDate } from "../get-current-date";
import { isToolPart } from "../is-tool-part";
import { closeAgentBrowserSessionsForSessions } from "../agent-browser-cleanup";
import { processStopsSettled } from "../background-processes";
import { report } from "../reporter";
import {
  isWorking,
  latestStep,
  leftRunning,
  ownMessages,
  type SessionRef,
} from "./activity";
import { chatDigest, lookAtTasksOut, markChatUnread } from "./chats";
import { type LeftRunning } from "./left-running";
import { latestStepIn } from "./step-label";
import { appWakeNote } from "../chat-app-changes";
import { listChatIds } from "./chat-records";
import {
  type ChatTask,
  childTask,
  listChildTasks,
  sessionRole,
  markTaskStopped,
} from "./children";
import { stepInFlight } from "./in-flight";
import { taskBoxOf } from "./task-box-line";
import { lastAssistantText, withoutEarlierReplies } from "./latest-session";
import {
  appClosedLine,
  cutShort,
  endedByRestart,
  endedWithoutWords,
  restartedLine,
  type TaskEnding,
} from "./task-status";
import { trajectorySince } from "./steps";
import { type CallWaitMs, lastProgressAt, stallWatch } from "./stall";
import { replacesPendingEvent } from "./wake-event";
import {
  enqueueWake,
  holdWake,
  reviseWaitingWake,
  saveNote,
  type WakePart,
} from "./wake-queue";
import { WAKE_SUMMARY_MAX_LENGTH } from "./wake-summary";
import { TASK_COMMAND } from "../../model-text/commands/task-command";
import { type ChatId } from "../../schemas/chat-id";
import { cutText } from "../cut-note";
import { sleepsBetween } from "../awake-clock";
import { onChatArrival } from "../records/take-arrivals";
import {
  type AskActions,
  answerAsksAgain,
  answerAsksHere,
  answerAsksLeftHere,
  askedFromElsewhere,
  newsOfAsks,
  runsElsewhere,
  toldOf,
  watchAsksLeftOpen,
  watchedAsks,
} from "./tasks-elsewhere";
import {
  askedTurnEnded,
  giveUpTurnAsks,
  watchedTurnAsks,
} from "./turns-elsewhere";
import { watchForSleep } from "./wake-hold";
import { type WorkspaceServices } from "../workspace-services";
import { type Workspace } from "../workspace";

type TaskEvent = SessionMessageDataPart.TaskEventDataPart["events"][number];

/**
 * How long after a child finishes before the chat is woken. Long enough
 * that two children finishing together arrive as one note naming both, short
 * enough that a single finish still feels immediate.
 */
const WAKE_DEBOUNCE_MS = 1500;

/** How often working tasks are checked for a stall. */
const STALL_CHECK_MS = ms("30 seconds");

/** How many of a turn's steps a stall note carries, latest last. */
const STALL_STEPS = 6;

/** Which stalls have woken their chat, so the same stall wakes it less often each time. */
const stalls = stallWatch();

/**
 * Wakes a chat about one of its tasks with an event composed elsewhere,
 * through the same debounce and delivery a finish takes. What the eval
 * harness stands a task's finish in with, without the task doing the work.
 */
export function wakeChatWithTaskEvent(
  chatId: ChatId,
  event: TaskEvent,
  services: WorkspaceServices,
) {
  schedule(chatId, event, services);
}

/** Answers a chat's asks of this computer in turn with the arrivals', once the app started it. */
let answerAsksInTurn: ((chatId: ChatId) => void) | undefined;

/** Has a chat's asks of this computer answered, for one this computer made of itself. */
export function answerAsksSoon(chatId: ChatId): void {
  answerAsksInTurn?.(chatId);
}

/**
 * Wakes a chat when a task it created finishes a turn.
 *
 * One subscriber over the session-done project for the life of the process. A
 * finished session that belongs to a child of a chat becomes a
 * `data-taskEvent` part on a text-less user message in the chat's
 * session, which starts a turn there if it is idle and queues behind the
 * current one if it is not, the same as anything the user types.
 */
export function startChatWake(
  services: WorkspaceServices,
  {
    askActions,
    callWaitMs,
  }: {
    /** What this computer does for the asks other devices make of it. */
    askActions: AskActions;
    callWaitMs?: CallWaitMs;
  },
): void {
  // One at a time, in the order the turns ended. A task's end holds its
  // chat's wake as on its way from the moment it is heard, so the chat never
  // reads as settled while what the task said is being read for the note.
  let previous = Promise.resolve();
  const answerAsks = (chatId: ChatId) => {
    previous = previous
      .then(() => answerAsksHere(services.workspace, chatId, actions))
      .catch((error: unknown) => {
        report(error);
      });
  };
  answerAsksInTurn = answerAsks;
  watchForSleep();
  // One look on its way per chat, the newest asked for.
  const looks = new Map<ChatId, NodeJS.Timeout>();
  const actions: AskActions = {
    ...askActions,
    lookAgain: (chatId, inMs) => {
      clearTimeout(looks.get(chatId));
      const look = setTimeout(() => {
        looks.delete(chatId);
        answerAsks(chatId);
      }, inMs);
      look.unref();
      looks.set(chatId, look);
    },
  };
  publisher.subscribe("session.done", (payload) => {
    const release =
      sessionRole(payload.id, payload.sessionId) === "task" &&
      endMayWake(payload.notice)
        ? holdWake(payload.id)
        : undefined;
    const endedAt = getCurrentDate();
    previous = previous
      .then(() => onSessionDone({ ...payload, endedAt }, services))
      .catch((error: unknown) => {
        report(error);
      })
      .finally(release);
  });
  // A crash ends tasks without the quit's note, so the chat hears of them
  // as the next launch finds them cut off, in the same note a quit writes.
  publisher.subscribe("sessions.cutOff", (cutOff) => {
    previous = previous
      .then(() => noteTasksCutOffByCrash(cutOff))
      .catch((error: unknown) => {
        report(error);
      });
  });
  // Another computer's files bring news of the tasks this one asked it to
  // run, and the asks other devices made of this one. Every computer
  // answers its own devices' asks, whichever features are on, once another
  // device uses the workspace. All of it runs one step at a time on
  // `previous`, so an ask is answered once.
  onChatArrival((chatId) => {
    // An arrival can end a task the chat is due, and its wake is a few reads
    // away: held as on its way, the chat doesn't rest in between.
    const release = watchedAsks().includes(chatId)
      ? holdWake(chatId)
      : undefined;
    previous = previous
      .then(async () => {
        if (!(await otherDeviceUsesWorkspace())) {
          return;
        }
        await answerAsksHere(services.workspace, chatId, actions);
        await tellOfAsks(chatId, services);
        const sessionId = sessionOfChat(chatId);
        if (sessionId && (await askedTurnEnded(services.workspace, chatId))) {
          publisher.publish("turn.endedElsewhere", { id: chatId, sessionId });
        }
      })
      .catch((error: unknown) => {
        report(error);
      })
      .finally(release);
  });
  // Only what ended before now: a task that ends from here on tells its chat
  // itself.
  const startedAt = getCurrentDate();
  previous = previous
    .then(() => noteTasksLeftUntold(services.workspace, startedAt))
    .catch((error: unknown) => {
      report(error);
    });
  // What no arrival brings again is looked for at launch: this computer's
  // asks left open, and asks of this computer that reached it while it was
  // closed or that it took and has not started.
  previous = previous
    .then(async () => {
      if (!(await otherDeviceUsesWorkspace())) {
        return;
      }
      await watchAsksLeftOpen();
      await answerAsksLeftHere(services.workspace, actions);
    })
    .catch((error: unknown) => {
      report(error);
    });
  // A task that stops making progress wakes its chat with where it is, so
  // a hung model call or a task lost in the weeds is found by the agent
  // rather than by the person. One still calling tools never does.
  const timer = setInterval(() => {
    checkStalls(services, callWaitMs).catch((error: unknown) => {
      report(error);
    });
    // An ask another computer has not started is news only with time, so
    // the clock checks the asks this process has seen.
    for (const chatId of watchedAsks()) {
      previous = previous
        .then(() => tellOfAsks(chatId, services))
        .then(() => lookAtTasksOut(services.workspace, chatId))
        .catch((error: unknown) => {
          report(error);
        });
    }
    // A turn asked of another computer and not answered by the give-up
    // time is taken back.
    for (const chatId of watchedTurnAsks()) {
      previous = previous
        .then(() => giveUpTurnAsks(chatId))
        .catch((error: unknown) => {
          report(error);
        });
    }
    // A task this computer took and failed to start is tried again, and a
    // turn waiting on its files looked at again.
    previous = previous
      .then(() => answerAsksAgain(services.workspace, actions))
      .catch((error: unknown) => {
        report(error);
      });
  }, STALL_CHECK_MS);
  timer.unref();
}

/**
 * Wakes the chat an app was asked for in with the user's answer to that ask:
 * a sign-in finished, a key saved, a decline, a failure. Only that chat, and
 * only while it is still there: a change nobody in a conversation asked
 * for (a disconnect or a removal on the app's page) wakes nothing, and
 * reaches each chat on the next message the user writes there, or its next
 * scheduled run (`detectChatAppChanges`). The note also tells every change since the
 * chat was last told of its apps, and carries the apps as they now stand,
 * so that chat's next message does not say the same thing again.
 */
export async function wakeChatForApp(
  events: SessionMessageDataPart.AppEventDataPart["events"],
  services: WorkspaceServices,
  asked: ChatId,
  {
    ask,
    notOnCard,
    quiet,
    signIns,
  }: {
    /** The sign-in ask the note answers, which it names. */
    ask?: string;
    /** For a wake about a card, the apps its call named that never reached it. */
    notOnCard?: SessionMessageDataPart.NotOnCard;
    /** Leaves the note without starting a turn, read with the person's next message. */
    quiet?: boolean;
    /** For an app asked for on a card with others, every app on the card as it stands. */
    signIns?: SessionMessageDataPart.SignInProgress;
  } = {},
): Promise<void> {
  if (!resolveChat(asked)) {
    return;
  }
  const sessionId = sessionOfChat(asked);
  if (sessionId === undefined) {
    return;
  }
  const note = await appWakeNote({
    apps: services.apps,
    chatId: asked,
    events,
    notOnCard,
    sessionId,
    signIns,
  });
  if (note.isErr()) {
    throw note.error;
  }
  const part = {
    data: { ...note.value, ...(ask && { ask }) },
    type: "data-appEvent" as const,
  };
  if (quiet) {
    await saveNote(asked, sessionId, part);
    return;
  }
  await enqueueWake({ chatId: asked, part, sessionId, services });
}

/**
 * Wakes every session that asked on a card with the person's answer to it,
 * or joins each one's turn at its next step when it is still going: a task's
 * own session for each task that ran into a folder or an app, the chat's when
 * the chat did or asked a question. The wakes run side by side, so one that
 * fails does not hold back the others.
 */
export async function wakeAskers(
  part: Extract<
    WakePart,
    { type: "data-permissionAnswer" | "data-questionAnswer" }
  >,
  services: WorkspaceServices,
  chatId: ChatId,
  askingSessionIds: StoreId.Session[],
): Promise<void> {
  await Promise.all(
    askingSessionIds.map((sessionId) =>
      enqueueWake({ chatId, part, sessionId, services }),
    ),
  );
}

/**
 * What a quit writes for the sessions it is about to stop
 * (`stopAgentsForQuit`): settles the call each one that is a task had in
 * flight as cut off now, writes its chat the note, one per chat, and marks
 * the task as stopped by the app, which the task list reads.
 */
export async function noteTasksInterruptedByQuit(
  sessions: readonly { chatId: ChatId; sessionId: StoreId.Session }[],
): Promise<void> {
  const tasks = (
    await Promise.all(
      sessions.map(({ chatId, sessionId }) => childTask(chatId, sessionId)),
    )
  ).filter((task) => task !== undefined);
  const byChat = new Map<ChatId, ChatTask[]>();
  for (const task of tasks) {
    byChat.set(task.chatId, [...(byChat.get(task.chatId) ?? []), task]);
  }
  await Promise.all(
    [...byChat].map(async ([chatId, chatTasks]) => {
      // Ahead of the note, which says how long each task worked: a call
      // still open has no end, and the run it cut off would be counted
      // without it. The stop that follows finds the call already settled.
      const closedAt = getCurrentDate();
      await Promise.all(
        chatTasks.map((task) => settleCutOffCalls(task, closedAt)),
      );
      const events = await Promise.all(
        (await reportedHere(chatTasks)).map(interruptedEvent),
      );
      const sessionId = sessionOfChat(chatId);
      // Ahead of the mark, which the next start takes as told.
      if (sessionId !== undefined && events.length > 0) {
        await saveNote(chatId, sessionId, {
          data: { events },
          type: "data-taskEvent",
        });
      }
      await Promise.all(
        chatTasks.map((task) => markTaskStopped(chatId, task.id, "app")),
      );
    }),
  );
}

/**
 * Writes a chat the note a quit writes, for its tasks a process that ended
 * without quitting (a crash, a force quit, the power going) left cut off,
 * and marks each as stopped by the app when it was found so (`at`). A task
 * whose turn already ended on a stop is left out: the quit or the person that
 * stopped it said so. So is one sent more since, which has gone on. The note
 * starts no turn, as the quit's does.
 */
async function noteTasksCutOffByCrash({
  at,
  id,
  sessionIds,
}: {
  at: Date;
  id: ChatId;
  sessionIds: readonly StoreId.Session[];
}): Promise<void> {
  const chatId = resolveChat(id);
  const chatSessionId = chatId ? sessionOfChat(chatId) : undefined;
  if (
    !chatId ||
    chatSessionId === undefined ||
    !(await hasConversation(chatId))
  ) {
    return;
  }
  const tasks = (
    await Promise.all(
      sessionIds.map(async (sessionId) => {
        const task = await childTask(chatId, sessionId);
        const turns = await ChatReads.turns({ chatId, sessionId });
        return task &&
          task.stoppedBy === undefined &&
          !turns.unwrapOr([]).some((turn) => turn.at > at)
          ? task
          : undefined;
      }),
    )
  ).filter((task) => task !== undefined);
  if (tasks.length === 0) {
    return;
  }
  const events = await Promise.all(
    (await reportedHere(tasks)).map(interruptedEvent),
  );
  // Ahead of the mark, which a later start takes as told.
  if (events.length > 0) {
    await saveNote(chatId, chatSessionId, {
      data: { events },
      type: "data-taskEvent",
    });
  }
  await Promise.all(
    tasks.map((task) => markTaskStopped(chatId, task.id, "app", at)),
  );
}

/** How long before a start a task's turn can have ended and its chat still be told. */
const UNTOLD_LOOK_BACK_MS = ms("1 day");

/**
 * Writes each chat a note of its tasks that ended a turn on this computer
 * within a day before this process started, at `startedAt`, and that it was
 * never told of, since the app closed before the wake reached it, or, for a
 * turn since the app launched (`launchedAt`), chats restarted. The note
 * starts no turn: the chat is marked unread, and the person goes on from it.
 * A turn that was stopped or came to rest on a card is left out: a stop
 * leaves a note of its own, and a card is up for the person already. One cut
 * off gets the note a crash leaves (`noteTasksCutOffByCrash`), which the
 * process that found it so ended too soon to write.
 */
export async function noteTasksLeftUntold(
  workspace: Workspace,
  startedAt: Date,
): Promise<void> {
  const since = startedAt.getTime() - UNTOLD_LOOK_BACK_MS;
  for (const chatId of chatIds()) {
    try {
      if (await chatLoggedSince(chatId, chatRecords().device, since)) {
        await noteTasksUntoldIn(workspace, chatId, { since, startedAt });
      }
    } catch (error) {
      report(error);
    }
  }
}

async function noteTasksUntoldIn(
  workspace: Workspace,
  chatId: ChatId,
  { since, startedAt }: { since: number; startedAt: Date },
): Promise<void> {
  const chatSessionId = sessionOfChat(chatId);
  // From the index, so a chat with no tasks costs no read of its records.
  const digest =
    chatSessionId && (await chatDigest(workspace, chatId, chatSessionId));
  if (!digest || digest.tasks.length === 0) {
    return;
  }
  // Earlier versions too: a note an edited message took out was still told.
  const said = await ChatReads.transcript({
    chatId,
    earlierVersions: true,
    sessionId: chatSessionId,
  });
  if (said.isErr() || said.value.length === 0) {
    return;
  }
  const { launchedAt } = chatRecords();
  const cutOff: { at: Date; id: StoreId.Session }[] = [];
  const untold: { at: Date; event: TaskEvent }[] = [];
  for (const task of await listChildTasks(chatId)) {
    const ref = { chatId, sessionId: task.id };
    const turn = (await ChatReads.turns(ref)).unwrapOr([]).at(-1);
    const ended = turn?.ended;
    const toldAt = toldOf(said.value, task.id).lastAt;
    if (
      !ended ||
      turn.device !== chatRecords().device ||
      ended.at.getTime() < since ||
      ended.at >= startedAt ||
      (toldAt !== undefined && toldAt >= ended.at)
    ) {
      continue;
    }
    if (ended.how === "cutOff") {
      cutOff.push({ at: ended.at, id: task.id });
      continue;
    }
    if (
      !TOLD_BY_WAKE.has(ended.how) ||
      (await askedFromElsewhere(chatId, task.id))
    ) {
      continue;
    }
    untold.push({
      at: ended.at,
      event: {
        ...(await endedEvent(task, await latestTurnOutcome(ref))),
        ...(launchedAt && ended.at >= launchedAt && { restarted: true }),
      },
    });
  }
  const lastCutOff = max(cutOff, ({ at }) => at.getTime());
  if (lastCutOff) {
    await noteTasksCutOffByCrash({
      at: lastCutOff.at,
      id: chatId,
      sessionIds: cutOff.map(({ id }) => id),
    });
  }
  if (untold.length === 0) {
    return;
  }
  const events = sort(untold, ({ at }) => at.getTime()).map(
    ({ event }) => event,
  );
  const boxes = await Promise.all(
    events.map((event) => restOfBox(workspace, chatId, event.sessionId)),
  );
  const earlier = unique(boxes.flatMap((box) => box.earlier)).filter(
    (handle) => !events.some((event) => event.handle === handle),
  );
  await saveNote(chatId, chatSessionId, {
    data: {
      ...(earlier.length > 0 && { earlier }),
      events,
      foundAtLaunch: true,
      quiet: true,
    },
    type: "data-taskEvent",
  });
  await markChatUnread(chatId, { byUser: false });
}

/** How a task's turn ends that its chat hears of by a wake alone. */
const TOLD_BY_WAKE: ReadonlySet<string> = new Set<TurnOutcome>([
  "failed",
  "finished",
  "limit",
]);

/**
 * Ends the calls a task's last step left open as cut off by the app closing
 * at `closedAt`, in the words the stop and the next launch's sweep write. A
 * call that settles first is left as it is.
 */
async function settleCutOffCalls(task: ChatTask, closedAt: Date) {
  const ref = { chatId: task.chatId, sessionId: task.id };
  const last = (await ownMessages(ref)).findLast(
    (message) => message.role === "assistant",
  );
  for (const part of last?.parts.filter(isToolPart) ?? []) {
    if (!isOpenCall(part)) {
      continue;
    }
    const written = await ChatWrites.updatePart(
      {
        chatId: task.chatId,
        messageId: part.metadata.messageId,
        partId: part.metadata.id,
        sessionId: part.metadata.sessionId,
      },
      (current) =>
        isToolPart(current) && isOpenCall(current)
          ? // The part union is discriminated by tool type as well as by
            // state, so a spread that moves only the state lands on no
            // member of it; these are the fields an errored call carries.
            ({
              ...current,
              errorText: INTERRUPTED_TOOL_CALL_ERROR_TEXT,
              metadata: { ...current.metadata, endedAt: closedAt },
              state: "output-error",
            } as SessionMessagePart.Type)
          : current,
    );
    if (written.isErr()) {
      report(written.error);
    }
  }
}

function isOpenCall(part: SessionMessagePart.ToolPart): boolean {
  return part.state === "input-available" || part.state === "input-streaming";
}

/**
 * What the chat is told about one task the app's closing cut off, or chats
 * restarting: a run of the workspace's host process that ended while the app
 * stayed open.
 */
async function interruptedEvent(task: ChatTask): Promise<TaskEvent> {
  const ref = { sessionId: task.id, chatId: task.chatId };
  const usage = await getUsageSummary(task.chatId, { sessionId: task.id });
  const running = leftRunning(task.id);
  // At a quit the turn is still at work, and no less the one to tell of.
  const turns = await ChatReads.turns(ref);
  const messages = withoutEarlierReplies(
    await ownMessages(ref),
    turns.unwrapOr([]),
  );
  const step = latestStepIn(messages);
  const restarted = endedByRestart(messages);
  return {
    activeMs: usage.activeMs,
    cachedTokens: usage.inputTokenDetails.cacheReadTokens,
    ended: restarted ? restartedLine(step) : appClosedLine(step),
    handle: task.handle,
    ...(restarted && { restarted: true as const }),
    ...(running.length > 0 ? { running } : {}),
    sessionId: task.id,
    status: "done",
    stoppedBy: "app",
    title: task.title,
    tokens: usage.inputTokens + usage.outputTokens,
  };
}

/**
 * The tasks among these that this computer tells their chat about: all
 * but those another computer asked it to run, which that computer reports.
 */
async function reportedHere(tasks: ChatTask[]): Promise<ChatTask[]> {
  const asked = await Promise.all(
    tasks.map((task) => askedFromElsewhere(task.chatId, task.id)),
  );
  return tasks.filter((_, index) => asked[index] === undefined);
}

/**
 * Tells a chat what came of the tasks this computer asked others to run
 * (`newsOfAsks`): a turn ended through the note a task here wakes it with,
 * and an ask not started through a note of its own.
 */
async function tellOfAsks(
  chatId: ChatId,
  services: WorkspaceServices,
): Promise<void> {
  for (const news of await newsOfAsks(chatId)) {
    if (news.kind === "ended") {
      // The person's stop leaves a note that starts no turn, as one here
      // does; the app closing there is news this computer tells.
      const notice = news.stoppedBy && {
        by: news.stoppedBy,
        wakesChat: true,
      };
      await onSessionDone(
        { id: chatId, sessionId: news.sessionId, ...(notice && { notice }) },
        services,
      );
    } else if (news.quiet) {
      const chatSessionId = sessionOfChat(chatId);
      if (chatSessionId !== undefined) {
        await saveNote(chatId, chatSessionId, {
          data: { events: [news.event] },
          type: "data-taskEvent",
        });
      }
    } else {
      schedule(chatId, news.event, services);
    }
  }
}

async function checkStalls(
  services: WorkspaceServices,
  callWaitMs: CallWaitMs | undefined,
) {
  const now = Date.now();
  // Only a chat's task reports in, and only one at work is read.
  const working = (
    await Promise.all(
      listChatIds()
        // From memory first, so a chat with nothing at work costs no read
        // of its records.
        .filter((chatId) => isWorking(services.workspace, chatId))
        .map((chatId) =>
          listChildTasks(chatId, (id) =>
            isWorking(services.workspace, chatId, id),
          ),
        ),
    )
  ).flat();
  stalls.keepOnly(new Set(working.map((task) => task.id)));
  // A task another computer asked for is that computer's to report.
  for (const task of await reportedHere(working)) {
    const { chatId } = task;
    const ref = { sessionId: task.id, chatId };
    const messages = await ownMessages(ref);
    const progressAt = lastProgressAt(
      messages,
      now,
      callWaitMs && ((part) => callWaitMs(part, chatId)),
    );
    const due =
      progressAt === undefined
        ? undefined
        : stalls.check(task.id, progressAt, now);
    if (!due) {
      continue;
    }
    const event = await stalledEvent({
      ...ref,
      handle: task.handle,
      title: task.title,
      turnStart: messages.findLast((message) => message.role === "user")
        ?.metadata.createdAt,
    });
    // The note took several reads to compose; a task that finished meanwhile
    // has already woken the chat with its finish.
    if (!isWorking(services.workspace, chatId, task.id)) {
      continue;
    }
    // Since the stall began or was last reported, so a sleep is named once.
    const slept = sleepsBetween(due.since, now);
    schedule(chatId, slept.length > 0 ? { ...event, slept } : event, services);
  }
}

async function onSessionDone(
  {
    endedAt,
    id,
    notice: stop,
    sessionId,
  }: {
    /** When its turn ended here, which this can come seconds after; none for one another computer ran. */
    endedAt?: Date;
    id: ChatId;
    notice?: StopNotice;
    sessionId: StoreId.Session;
  },
  services: WorkspaceServices,
) {
  // Only a chat is woken, by a task of its own.
  const chatId = resolveChat(id);
  // Taken whether or not a note follows, so none carries into another turn's.
  const refused = takeRoleRefusals(sessionId);
  const task = chatId ? await childTask(chatId, sessionId) : undefined;
  if (!chatId || !task) {
    return;
  }
  dropWaitingStall(chatId, sessionId);
  const ref = { sessionId, chatId };
  // Read as the turn ends rather than at delivery, a debounce later: a process
  // that exits in between was the task's own doing and is not news. A stop of
  // its processes already under way, as the person's Stop of the task sends
  // beside the turn's, is waited out first, so what it ends is not named.
  await processStopsSettled(sessionId);
  const running = leftRunning(sessionId);
  const outcome = await latestTurnOutcome(ref);
  // A card it ran into that is still up is something it cannot go on without,
  // whatever it said; a stopped turn waits on none, since the person's Stop
  // takes it off its cards.
  const cards = stop ? [] : await openAsksOf(chatId, sessionId);
  // The computer running it marks its own stop, as of the turn's end, so what
  // the task was sent since is not stopped by it.
  if (stop && !(await runsElsewhere(chatId, sessionId))) {
    await markTaskStopped(chatId, sessionId, stop.by, endedAt);
  }
  // The pages it leaves open, which the chat may show the user.
  const tabs = await openTabsOf({
    ...ref,
    browser: services.browser,
    tabHost: services.tabHost,
  });
  // Its agent-browser daemons, which would otherwise idle out on their own
  // clock; a later `instrument task send` starts them again.
  void closeAgentBrowserSessionsForSessions([sessionId]).catch(report);
  if (stop && !stop.wakesChat) {
    return;
  }
  // The computer that asked for it tells the chat, from its log.
  if (await askedFromElsewhere(chatId, sessionId)) {
    return;
  }
  // A chat nobody has written in has no conversation to report to: the eval
  // harness runs a task case in one (`evals/lib/start-run.ts`), with the
  // model its task runs on and nothing said.
  if (!(await hasConversation(chatId))) {
    return;
  }

  const event = await endedEvent(task, {
    ...outcome,
    cards,
    refused,
    running,
    stoppedByPerson: stop?.by === "person",
    tabs,
  });
  if (stop?.by === "person") {
    const chatSessionId = sessionOfChat(chatId);
    const box = stop.wholeChat
      ? undefined
      : await restOfBox(services.workspace, chatId, sessionId);
    if (box && box.stillWorking.length === 0 && box.earlier.length > 0) {
      // The rest of its box is through, and nothing else will wake the chat
      // for what they found.
      schedule(chatId, event, services, { earlier: box.earlier });
    } else if (chatSessionId !== undefined) {
      await saveNote(chatId, chatSessionId, {
        data: { events: [event] },
        type: "data-taskEvent",
      });
    }
    return;
  }
  await tellOfEnd(chatId, event, services, {
    onFolderCard:
      cards.length > 0 &&
      event.needs?.length === cards.length &&
      cards.every(isOpenFolderCardHere) &&
      (await endedAsking(ref)),
  });
}

/** What a task said in the turn it ended last, and how that turn ended where its words don't say. */
interface TaskOutcome {
  ending: TaskEnding | undefined;
  said: string | undefined;
}

async function latestTurnOutcome(ref: SessionRef): Promise<TaskOutcome> {
  // What the task's agent said, never what the chat said before it.
  const said = await lastAssistantText(ref);
  // A turn cut short, or with no words, ended on a stop, a limit, or a model
  // error, and the note has to say which: the chat continues one of those
  // with `instrument task send`, and leaves one the user stopped alone.
  const ending =
    said === undefined ? await endedWithoutWords(ref) : await cutShort(ref);
  return { ending, said };
}

/** What a chat is told of a turn a task of its ended. */
async function endedEvent(
  task: ChatTask,
  {
    cards = [],
    ending,
    refused = [],
    running = [],
    said,
    stoppedByPerson = false,
    tabs = [],
  }: TaskOutcome & {
    /** The cards it ran into that are still up. */
    cards?: Ask[];
    refused?: string[];
    running?: LeftRunning[];
    stoppedByPerson?: boolean;
    tabs?: NonNullable<TaskEvent["tabs"]>;
  },
): Promise<TaskEvent> {
  // What the task cannot go on without, listed apart from its words, so a
  // turn that ended blocked reads as waiting rather than finished and the
  // fence is not said twice.
  const needs = [
    ...(said === undefined ? [] : needsNamedIn(said)),
    ...cards.map(cardNeed),
  ];
  const usage = await getUsageSummary(task.chatId, { sessionId: task.id });
  // What the task said it made, read from the whole receipt before the
  // ceiling cuts it: the fence is the receipt's last lines, and a long
  // receipt would otherwise lose it. The note carries the receipt itself;
  // this is for the card, which draws the files as chips. The task works in
  // the chat's folder with the chat's folders, so what it said names every
  // path the way the chat reads it.
  const files = said === undefined ? [] : filesNamedIn(said);
  const summary =
    said === undefined
      ? undefined
      : cutText(
          needs.length > 0 ? withoutNeedsFences(said) : said,
          WAKE_SUMMARY_MAX_LENGTH,
          `\`${TASK_COMMAND.name} log ${task.handle}\` has the rest`,
        );
  return {
    activeMs: usage.activeMs,
    cachedTokens: usage.inputTokenDetails.cacheReadTokens,
    ...(ending
      ? {
          ended: stoppedByPerson
            ? `Stopped by the user${ending.stoppedWhile ? ` while ${ending.stoppedWhile}` : ""}`
            : ending.line,
        }
      : {}),
    ...(files.length > 0 ? { files } : {}),
    handle: task.handle,
    ...(needs.length > 0 ? { needs } : {}),
    ...(refused.length > 0 ? { refused } : {}),
    ...(ending?.resumable ? { resumable: true } : {}),
    ...(running.length > 0 ? { running } : {}),
    status: ending?.failed ? "error" : "done",
    ...(stoppedByPerson ? { stoppedBy: "person" } : {}),
    summary,
    sessionId: task.id,
    ...(tabs.length > 0 ? { tabs } : {}),
    title: task.title,
    tokens: usage.inputTokens + usage.outputTokens,
  };
}

/**
 * Tells a chat a task's turn ended. One whose box still has others working
 * is written as a quiet note, so tasks started together are answered once,
 * by the wake of the last of them. So is one that ended on a folder card
 * (`onFolderCard`), which says all the chat could, unless it is the last of
 * its box and the others' answer is due. Any other the chat can do something
 * about now (it needs something, it failed, it can be picked up again) wakes
 * it at once.
 */
async function tellOfEnd(
  chatId: ChatId,
  event: TaskEvent,
  services: WorkspaceServices,
  { onFolderCard }: { onFolderCard: boolean },
): Promise<void> {
  const chatSessionId = sessionOfChat(chatId);
  const { earlier, stillWorking } = await restOfBox(
    services.workspace,
    chatId,
    event.sessionId,
  );
  const isLast = stillWorking.length === 0;
  const box = !isLast
    ? { stillWorking }
    : earlier.length > 0
      ? { earlier }
      : {};
  const canWait =
    event.status === "done" &&
    !event.resumable &&
    (onFolderCard
      ? !isLast || earlier.length === 0
      : !isLast && !event.needs?.length);
  if (!canWait || chatSessionId === undefined) {
    schedule(chatId, event, services, box);
    return;
  }
  await saveNote(chatId, chatSessionId, {
    data: { ...box, events: [event], quiet: true },
    type: "data-taskEvent",
  });
}

/**
 * The other tasks in a task's box, by handle: those still working on this
 * computer, and those whose finish was told in a quiet note no wake has
 * answered for, a launch's note counting as one: the person's Continue on it,
 * or whatever they send next, asks for its answer. One on another computer
 * holds nobody back, since a computer that goes to sleep partway says nothing
 * for as long as it sleeps.
 */
async function restOfBox(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<{ earlier: string[]; stillWorking: string[] }> {
  const chatSessionId = sessionOfChat(chatId);
  const box =
    chatSessionId &&
    (await taskBoxOf({ chatId, sessionId: chatSessionId, task: sessionId }));
  if (!box) {
    return { earlier: [], stillWorking: [] };
  }
  const others = sort(
    await listChildTasks(chatId, (id) => id !== sessionId && box.includes(id)),
    (task) => task.createdAt.getTime(),
  );
  const working = await reportedHere(
    others.filter((task) => isWorking(workspace, chatId, task.id)),
  );
  const quiet = new Set<string>();
  const history = await ChatReads.transcript({
    chatId,
    live: false,
    sessionId: chatSessionId,
  });
  for (const message of history.isOk() ? history.value : []) {
    for (const part of message.parts) {
      if (part.type !== "data-taskEvent") {
        continue;
      }
      for (const { needs, sessionId: told } of part.data.quiet
        ? part.data.events
        : []) {
        if (needs?.length || part.data.foundAtLaunch) {
          quiet.delete(told);
        } else {
          quiet.add(told);
        }
      }
      for (const handle of part.data.earlier ?? []) {
        const answered = others.find((task) => task.handle === handle);
        if (answered) {
          quiet.delete(answered.id);
        }
      }
    }
  }
  return {
    earlier: others
      .filter((task) => quiet.has(task.id) && !working.includes(task))
      .map((task) => task.handle),
    stillWorking: working.map((task) => task.handle),
  };
}

/**
 * Whether a task's turn ending this way can wake its chat, as
 * `onSessionDone` decides: never on a stop that wakes nothing (the chat's
 * own `instrument task stop`, the app's quit), nor on the person's, which
 * leaves a note instead.
 */
function endMayWake(stop: StopNotice | undefined): boolean {
  return stop === undefined || (stop.wakesChat && stop.by !== "person");
}

/**
 * Whether anything has been said in a chat's own session. A store that
 * cannot be read counts as said, so a hiccup does not swallow a task's news.
 */
async function hasConversation(chatId: ChatId): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    return false;
  }
  const ids = await ChatReads.messageIds({ chatId, sessionId });
  return ids.isErr() || ids.value.length > 0;
}

/**
 * A card a task's turn ended on, as the note lists what the task cannot go
 * on without: the kind and what it names, in the chat's spelling of a folder,
 * and that the person's answer wakes the task, so the chat need not.
 */
function cardNeed(card: Ask): string {
  const waits =
    card.kind === "sign-in"
      ? "waiting for the person"
      : "waiting for the person's answer";
  return `${cardNamed(card)}, on the card in this chat ${waits}, which wakes it`;
}

/**
 * Whether a card is a folder's, waiting on the person's answer on this
 * computer. It says which folder and why, a notification tells of it, and
 * the answer wakes the task, so the chat has nothing to add. A Mac app's is
 * not one, since its task often has other work the chat can send it back to.
 */
function isOpenFolderCardHere(card: Ask): boolean {
  return card.kind === "folder" && card.here && card.status === "open";
}

/**
 * Whether a task's turn ended on asking for a folder or an app, rather than
 * on words with a card of an earlier turn's still up.
 */
async function endedAsking(ref: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}): Promise<boolean> {
  const last = (await ownMessages(ref)).findLast(
    (message) => message.role === "assistant",
  );
  return (
    last?.parts.some(
      (part) =>
        part.type === "tool-ask_permission" &&
        part.state === "output-available" &&
        part.output.state === "asked",
    ) ?? false
  );
}

/** A card's kind and what it names, in the chat's spelling of a folder. */
export function cardNamed(card: Ask): string {
  if (card.kind === "question") {
    return `question: ${card.question}`;
  }
  if (card.kind === "sign-in") {
    return `sign-in: ${askedAppNames(card.apps).join(", ")}`;
  }
  if (card.kind === "pick") {
    return `${card.of} to choose: ${card.what}`;
  }
  if (card.kind === "print") {
    return `print: ${shellPath(card.file)}`;
  }
  const what = card.kind === "folder" ? shellPath(card.target) : card.target;
  return `${card.kind}: ${what}`;
}

/**
 * Says a task that was waiting on a card was stopped, as the end of a turn
 * stopped the same way does: its row keeps who stopped it, and when the
 * person did, its chat gets the note, which starts no turn. The chat's own
 * `instrument task stop` says so in its output instead. Such a task has no turn for the
 * stop to end, so no session's end says it.
 */
export async function noteTaskStoppedOnCard(
  chatId: ChatId,
  sessionId: StoreId.Session,
  services: WorkspaceServices,
  by: Extract<Stopper, "agent" | "person">,
  { wholeChat = false }: { wholeChat?: boolean } = {},
): Promise<void> {
  await onSessionDone(
    {
      id: chatId,
      notice: {
        by,
        wakesChat: by === "person",
        ...(wholeChat ? { wholeChat } : {}),
      },
      sessionId,
    },
    services,
  );
}

/**
 * Wakes a chat once its task has ended, after the chat's own
 * `instrument task stop` gave up waiting to see it go idle: that stop wakes
 * nothing as the turn ends, and its result says the chat will be told.
 */
export function wakeChatOnceStopped(
  task: ChatTask,
  services: WorkspaceServices,
): void {
  const tell = () =>
    schedule(
      task.chatId,
      {
        ended: "Stopped by you",
        handle: task.handle,
        sessionId: task.id,
        status: "done",
        title: task.title,
      },
      services,
    );
  if (!isWorking(services.workspace, task.chatId, task.id)) {
    tell();
    return;
  }
  const stopHearing = publisher.subscribe("session.done", ({ sessionId }) => {
    if (sessionId !== task.id) {
      return;
    }
    stopHearing();
    tell();
  });
}

/** The key a chat's task events wait out the debounce together under. */
const TASKS_WAKE_KEY = "tasks";

/**
 * Takes a task's stall out of the wake waiting to tell its chat of it: its
 * turn ended meanwhile, and what the end leaves the chat may wake nothing.
 */
function dropWaitingStall(chatId: ChatId, sessionId: StoreId.Session) {
  reviseWaitingWake({ chatId, key: TASKS_WAKE_KEY }, (part) => {
    if (part.type !== "data-taskEvent") {
      return part;
    }
    const events = part.data.events.filter(
      (event) => event.sessionId !== sessionId || event.status !== "overdue",
    );
    return events.length > 0
      ? { ...part, data: { ...part.data, events } }
      : undefined;
  });
}

function schedule(
  chatId: ChatId,
  event: TaskEvent,
  services: WorkspaceServices,
  box: Pick<
    SessionMessageDataPart.TaskEventDataPart,
    "earlier" | "stillWorking"
  > = {},
) {
  void enqueueWake({
    chatId,
    debounceMs: WAKE_DEBOUNCE_MS,
    key: TASKS_WAKE_KEY,
    merge: mergeTaskEvents,
    part: { data: { ...box, events: [event] }, type: "data-taskEvent" },
    services,
  });
}

/**
 * The events of a task wake waiting out the debounce with one more, by the
 * task each is about, or none when the newer one is stale beside what waits.
 */
function mergeTaskEvents(
  waiting: WakePart,
  next: WakePart,
): WakePart | undefined {
  if (waiting.type !== "data-taskEvent" || next.type !== "data-taskEvent") {
    return next;
  }
  const events = new Map(
    waiting.data.events.map((each) => [each.sessionId, each]),
  );
  for (const event of next.data.events) {
    if (!replacesPendingEvent(events.get(event.sessionId), event)) {
      return undefined;
    }
    // Last, so the newest event is the note's last, whose reading of the
    // chat's own cards the note gives.
    events.delete(event.sessionId);
    events.set(event.sessionId, event);
  }
  const ended = new Set(
    [...events.values()]
      .filter((event) => event.status === "done" || event.status === "error")
      .map((event) => event.handle),
  );
  // Of different boxes, or of one at different moments: what either says,
  // less the tasks the note itself says ended.
  const joined = (key: "earlier" | "stillWorking") => {
    const handles = unique([
      ...(waiting.data[key] ?? []),
      ...(next.data[key] ?? []),
    ]).filter((handle) => !ended.has(handle));
    return handles.length > 0 ? { [key]: handles } : {};
  };
  return {
    data: {
      ...joined("earlier"),
      ...joined("stillWorking"),
      events: [...events.values()],
    },
    type: "data-taskEvent",
  };
}

/**
 * The window's tabs a task drove that are still open, by the id `tab` takes,
 * the latest first: a result the task left on a page is in one of these,
 * and nowhere in the task's own transcript.
 */
export async function openTabsOf({
  browser,
  chatId,
  sessionId,
  tabHost,
}: ChatTabsOptions & {
  browser: Pick<BrowserConfig, "getTargetMeta">;
  sessionId: StoreId.Session;
}): Promise<NonNullable<TaskEvent["tabs"]>> {
  const tabs: NonNullable<TaskEvent["tabs"]> = [];
  const acted = tabsActedInBy(sessionId);
  // Each tab by the page drawing it now.
  const listed =
    acted.length === 0
      ? undefined
      : await chatPageTabs({ browser, chatId, tabHost });
  // Kept by the tab's id, or by its page's, as an earlier build kept it.
  const opened = new Set<string>(
    acted.length === 0
      ? []
      : (await getChatState(chatDir(chatId))).openedTabs.map((tab) => tab.id),
  );
  const open = acted.flatMap((id) => {
    const page = pageTabNamed(listed, id)?.targetId ?? pageOfTab(id);
    return page !== undefined && browser.getTargetMeta(page) !== null
      ? [{ id, page }]
      : [];
  });
  for (const { id, page } of open) {
    const url = browser.getTargetAddress(page);
    tabs.push({
      id,
      ...(url === undefined
        ? {}
        : { url: await chatSpellingOfUrl(url, chatId) }),
      ...(opened.has(id) || opened.has(page) ? {} : { theirs: true as const }),
    });
  }
  return tabs;
}

/**
 * A tab's address as the chat names it: a page on this computer by the
 * chat's own path to it, or as a file outside its folders, never by where it
 * is on disk. A task works in the chat's folder with the chat's folders, so
 * its pages are named the same way.
 */
export async function chatSpellingOfUrl(
  url: string,
  chatId: ChatId,
): Promise<string> {
  if (!isLocalAddress(url)) {
    return url;
  }
  const layout = await sessionLayout({ chatId });
  const agentPath = agentPathOfFileUrl(layout, url);
  if (agentPath === null) {
    return agentSpellingOfFileUrls(url, layout);
  }
  return `file://${agentPath}`;
}

/**
 * Where a stalled task stands: how long and how much so far, where it has
 * gone this turn, and what the step running now is doing and for how long,
 * which says what stalled.
 */
async function stalledEvent({
  handle,
  sessionId,
  chatId,
  title,
  turnStart,
}: {
  handle: string;
  sessionId: StoreId.Session;
  chatId: ChatId;
  title: string;
  turnStart: Date | undefined;
}): Promise<TaskEvent> {
  const ref = { sessionId, chatId };
  const usage = await getUsageSummary(chatId, { sessionId });
  const trajectory = await trajectorySince(ref, turnStart ?? new Date());
  return {
    activeMs: usage.activeMs,
    cachedTokens: usage.inputTokenDetails.cacheReadTokens,
    handle,
    inFlight: await stepInFlight(ref),
    status: "overdue",
    steps: trajectory.slice(-STALL_STEPS),
    sessionId,
    summary: await latestStep(ref),
    title,
    tokens: usage.inputTokens + usage.outputTokens,
  };
}
