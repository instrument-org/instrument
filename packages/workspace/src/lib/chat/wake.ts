import ms from "ms";

import { INTERRUPTED_TOOL_CALL_ERROR_TEXT } from "../../constants";
import { type WorkspaceActorRef } from "../../machines/workspace";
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
import { chatPageTabs, pageTabNamed } from "./chat-tabs";
import { openAsksOf } from "./open-asks";
import { closeAsksOf } from "./asks";
import { otherDeviceUsesWorkspace } from "../computers";
import { takeRoleRefusals } from "../capabilities/role-refusals";
import { resolveChat, sessionOfChat } from "../record-folders";
import { shellPath } from "../workspace-fs-layout";
import { sessionLayout } from "../session-layout";
import { ChatReads } from "../chat-reads";
import { getUsageSummary } from "../usage-summary";
import { getCurrentDate } from "../get-current-date";
import { isToolPart } from "../is-tool-part";
import { closeAgentBrowserSessionsForSessions } from "../agent-browser-cleanup";
import { processStopsSettled } from "../background-processes";
import { getWorkspaceConfig } from "../workspace-config";
import { isWorking, latestStep, leftRunning, ownMessages } from "./activity";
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
import { cutForNote, lastAssistantText } from "./latest-session";
import { appClosedLine, endedWithoutWords } from "./task-status";
import { trajectorySince } from "./steps";
import { type CallWaitMs, lastProgressAt, stallWatch } from "./stall";
import { replacesPendingEvent } from "./wake-event";
import {
  enqueueWake,
  holdWake,
  saveFailedTurn,
  saveNote,
  type WakePart,
} from "./wake-queue";
import { WAKE_SUMMARY_MAX_LENGTH } from "./wake-summary";
import { type ChatId } from "../../schemas/chat-id";
import { sleepsBetween } from "../awake-clock";
import { startAskedTask } from "../capabilities/task/fork";
import { onChatArrival } from "../records/take-arrivals";
import {
  type AskActions,
  answerAsksAgain,
  answerAsksHere,
  answerAsksLeftHere,
  askedFromElsewhere,
  newsOfAsks,
  runsElsewhere,
  watchAsksLeftOpen,
  watchedAsks,
} from "./tasks-elsewhere";
import {
  askedTurnEnded,
  giveUpTurnAsks,
  defaultModelHere,
  modelForListed,
  runTurnForMessage,
  watchedTurnAsks,
} from "./turns-elsewhere";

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
  workspaceRef: WorkspaceActorRef,
) {
  schedule(chatId, event, workspaceRef);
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
  workspaceRef: WorkspaceActorRef,
  { callWaitMs }: { callWaitMs?: CallWaitMs } = {},
): void {
  // One at a time, in the order the turns ended. A task's end holds its
  // chat's wake as on its way from the moment it is heard, so the chat never
  // reads as settled while what the task said is being read for the note.
  let previous = Promise.resolve();
  publisher.subscribe("session.done", (payload) => {
    const release =
      sessionRole(payload.id, payload.sessionId) === "task" &&
      endMayWake(payload.notice)
        ? holdWake(payload.id)
        : undefined;
    previous = previous
      .then(() => onSessionDone(payload, workspaceRef))
      .catch((error: unknown) => {
        getWorkspaceConfig().captureException(error);
      })
      .finally(release);
  });
  // A crash ends tasks without the quit's note, so the chat hears of them
  // as the next launch finds them cut off, in the same note a quit writes.
  publisher.subscribe("sessions.cutOff", ({ id, sessionIds }) => {
    previous = previous
      .then(() => noteTasksCutOffByCrash(id, sessionIds))
      .catch((error: unknown) => {
        getWorkspaceConfig().captureException(error);
      });
  });
  const actions = askActionsFor(workspaceRef);
  // Another computer's files bring news of the tasks this one asked it to
  // run, and the asks other devices made of this one. Every computer
  // answers its own devices' asks, whichever features are on, once another
  // device uses the workspace. All of it runs one step at a time on
  // `previous`, so an ask is answered once.
  onChatArrival((chatId) => {
    previous = previous
      .then(async () => {
        if (!(await otherDeviceUsesWorkspace())) {
          return;
        }
        await answerAsksHere(chatId, actions);
        await tellOfAsks(chatId, workspaceRef);
        const sessionId = sessionOfChat(chatId);
        if (sessionId && (await askedTurnEnded(chatId))) {
          publisher.publish("turn.endedElsewhere", { id: chatId, sessionId });
        }
      })
      .catch((error: unknown) => {
        getWorkspaceConfig().captureException(error);
      });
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
      await answerAsksLeftHere(actions);
    })
    .catch((error: unknown) => {
      getWorkspaceConfig().captureException(error);
    });
  // A task that stops making progress wakes its chat with where it is, so
  // a hung model call or a task lost in the weeds is found by the agent
  // rather than by the person. One still calling tools never does.
  const timer = setInterval(() => {
    checkStalls(workspaceRef, callWaitMs).catch((error: unknown) => {
      getWorkspaceConfig().captureException(error);
    });
    // An ask another computer has not started is news only with time, so
    // the clock checks the asks this process has seen.
    for (const chatId of watchedAsks()) {
      previous = previous
        .then(() => tellOfAsks(chatId, workspaceRef))
        .catch((error: unknown) => {
          getWorkspaceConfig().captureException(error);
        });
    }
    // A turn asked of another computer and not answered by the give-up
    // time is taken back.
    for (const chatId of watchedTurnAsks()) {
      previous = previous
        .then(() => giveUpTurnAsks(chatId))
        .catch((error: unknown) => {
          getWorkspaceConfig().captureException(error);
        });
    }
    // A task this computer took and failed to start is tried again, and a
    // turn waiting on its files looked at again.
    previous = previous
      .then(() => answerAsksAgain(actions))
      .catch((error: unknown) => {
        getWorkspaceConfig().captureException(error);
      });
  }, STALL_CHECK_MS);
  timer.unref();
}

/**
 * What this computer does for an ask another of the person's devices made
 * of it, once it has answered it taken.
 */
export function askActionsFor(workspaceRef: WorkspaceActorRef): AskActions {
  return {
    startTask: startAskedTask,
    failTurn: (chatId, sessionId) =>
      saveFailedTurn(
        chatId,
        sessionId,
        new Error(
          "The model this message asked for isn’t on the computer it was sent to.",
        ),
      ),
    runTurn: (chatId, message, model, { ask, choice, notes }) =>
      runTurnForMessage({
        chatId,
        choice,
        message,
        model,
        notes,
        turnAsk: ask,
        workspaceRef,
      }),
    stop: async (chatId, sessionId, by) => {
      // The computer that asked tells the chat of the stop, from the log.
      if (isWorking(chatId, sessionId)) {
        workspaceRef.send({
          type: "stopSessions",
          value: {
            id: chatId,
            notice: { by, wakesChat: false },
            ...(by === "agent" ? { reason: "chat" } : {}),
            sessionId,
          },
        });
        return;
      }
      // A turn that ended on a card: off its cards, and a task marked stopped.
      await closeAsksOf(chatId, sessionId);
      if (sessionRole(chatId, sessionId) !== "task") {
        return;
      }
      await noteTaskStoppedOnCard(
        chatId,
        sessionId,
        workspaceRef,
        by === "person" ? "person" : "agent",
      );
    },
    stoppable: async (chatId, sessionId) =>
      isWorking(chatId, sessionId) ||
      (await openAsksOf(chatId, sessionId)).length > 0,
    turnModel: async (listed) =>
      listed ? await modelForListed(listed) : await defaultModelHere(),
  };
}

/**
 * Wakes the chat an app was asked for in with the user's answer to that ask:
 * a sign-in finished, a key saved, a decline, a failure. Only that chat, and
 * only while it is still there: a change nobody in a conversation asked
 * for (a disconnect or a removal on the app's page) wakes nothing, and
 * reaches each chat on the next message the user writes there
 * (`detectChatAppChanges`). The note also tells every change since the
 * chat was last told of its apps, and carries the apps as they now stand,
 * so that chat's next message does not say the same thing again.
 */
export async function wakeChatForApp(
  events: SessionMessageDataPart.AppEventDataPart["events"],
  workspaceRef: WorkspaceActorRef,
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
  await enqueueWake({ chatId: asked, part, sessionId, workspaceRef });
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
  workspaceRef: WorkspaceActorRef,
  chatId: ChatId,
  askingSessionIds: StoreId.Session[],
): Promise<void> {
  await Promise.all(
    askingSessionIds.map((sessionId) =>
      enqueueWake({ chatId, part, sessionId, workspaceRef }),
    ),
  );
}

/**
 * Ends every task at work as the app quits, and leaves each chat a note
 * naming the tasks the quit cut off and what they had running in the
 * background, which the quit kills next. Run before those processes are
 * killed: their list lives only in this process, and a task whose command
 * dies under it would otherwise go on to its next step. The note starts no
 * turn, since nothing would run it; it is in the conversation for the person
 * to see after relaunch, and reaches the chat's agent with its next turn,
 * the way a chat's own interrupted turn is found then. Each task's row keeps
 * that the app stopped it, which the task list reads.
 */
export async function interruptTasksForQuit(
  workspaceRef: WorkspaceActorRef,
): Promise<void> {
  const { sessionRefsByChatId } = workspaceRef.getSnapshot().context;
  const alive = [...sessionRefsByChatId].flatMap(([chatId, refs]) =>
    refs.flatMap((ref) => {
      const snapshot = ref.getSnapshot();
      return snapshot.hasTag("agent.alive")
        ? [{ chatId, sessionId: snapshot.context.sessionId }]
        : [];
    }),
  );
  const interrupted = await noteTasksInterruptedByQuit(alive);
  for (const task of interrupted) {
    workspaceRef.send({
      type: "stopSessions",
      value: {
        id: task.chatId,
        notice: { by: "app", wakesChat: false },
        reason: "quit",
        sessionId: task.id,
      },
    });
  }
}

/**
 * The record half of {@link interruptTasksForQuit}: settles the call each of
 * these sessions that is a task had in flight as cut off now, marks the task
 * as stopped by the app, and writes its chat the note, one per chat. Returns
 * the tasks among them.
 */
export async function noteTasksInterruptedByQuit(
  sessions: { chatId: ChatId; sessionId: StoreId.Session }[],
): Promise<ChatTask[]> {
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
      await Promise.all(
        chatTasks.map((task) => markTaskStopped(chatId, task.id, "app")),
      );
      const sessionId = sessionOfChat(chatId);
      if (sessionId !== undefined && events.length > 0) {
        await saveNote(chatId, sessionId, {
          data: { events },
          type: "data-taskEvent",
        });
      }
    }),
  );
  return tasks;
}

/**
 * Writes a chat the note a quit writes, for its tasks a process that ended
 * without quitting (a crash, a force quit, the power going) left cut off,
 * and marks each as stopped by the app. A task whose turn already ended on
 * a stop is left out: the quit or the person that stopped it said so. The
 * note starts no turn, as the quit's does.
 */
async function noteTasksCutOffByCrash(
  id: ChatId,
  sessionIds: readonly StoreId.Session[],
): Promise<void> {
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
        return task && task.stoppedBy === undefined ? task : undefined;
      }),
    )
  ).filter((task) => task !== undefined);
  if (tasks.length === 0) {
    return;
  }
  const events = await Promise.all(
    (await reportedHere(tasks)).map(interruptedEvent),
  );
  await Promise.all(
    tasks.map((task) => markTaskStopped(chatId, task.id, "app")),
  );
  if (events.length === 0) {
    return;
  }
  await saveNote(chatId, chatSessionId, {
    data: { events },
    type: "data-taskEvent",
  });
}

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
      getWorkspaceConfig().captureException(written.error);
    }
  }
}

function isOpenCall(part: SessionMessagePart.ToolPart): boolean {
  return part.state === "input-available" || part.state === "input-streaming";
}

/** What the chat is told about one task the quit cut off. */
async function interruptedEvent(task: ChatTask): Promise<TaskEvent> {
  const ref = { sessionId: task.id, chatId: task.chatId };
  const usage = await getUsageSummary(task.chatId, { sessionId: task.id });
  const running = leftRunning(task.id);
  return {
    activeMs: usage.activeMs,
    ended: appClosedLine(await latestStep(ref)),
    handle: task.handle,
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
  workspaceRef: WorkspaceActorRef,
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
        workspaceRef,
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
      schedule(chatId, news.event, workspaceRef);
    }
  }
}

async function checkStalls(
  workspaceRef: WorkspaceActorRef,
  callWaitMs: CallWaitMs | undefined,
) {
  const now = Date.now();
  // Only a chat's task reports in, and only one at work is read.
  const working = (
    await Promise.all(
      listChatIds()
        // From memory first, so a chat with nothing at work costs no read
        // of its records.
        .filter((chatId) => isWorking(chatId))
        .map((chatId) => listChildTasks(chatId, (id) => isWorking(chatId, id))),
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
    if (!isWorking(chatId, task.id)) {
      continue;
    }
    // Since the stall began or was last reported, so a sleep is named once.
    const slept = sleepsBetween(due.since, now);
    schedule(
      chatId,
      slept.length > 0 ? { ...event, slept } : event,
      workspaceRef,
    );
  }
}

async function onSessionDone(
  {
    id,
    notice: stop,
    sessionId,
  }: {
    id: ChatId;
    notice?: StopNotice;
    sessionId: StoreId.Session;
  },
  workspaceRef: WorkspaceActorRef,
) {
  // Only a chat is woken, by a task of its own.
  const chatId = resolveChat(id);
  // Taken whether or not a note follows, so none carries into another turn's.
  const refused = takeRoleRefusals(sessionId);
  const task = chatId ? await childTask(chatId, sessionId) : undefined;
  if (!chatId || !task) {
    return;
  }
  const ref = { sessionId, chatId };
  // Read as the turn ends rather than at delivery, a debounce later: a process
  // that exits in between was the task's own doing and is not news. A stop of
  // its processes already under way, as the person's Stop of the task sends
  // beside the turn's, is waited out first, so what it ends is not named.
  await processStopsSettled(sessionId);
  const running = leftRunning(sessionId);
  // What the task's agent said, never what the chat said before it.
  const said = await lastAssistantText(ref);
  // A turn with no words ended on a stop, the step limit, or a model error,
  // and the note has to say which: the chat continues one of those
  // with `instrument task send`, and leaves one the user stopped alone.
  const ending = said === undefined ? await endedWithoutWords(ref) : undefined;
  // What the task cannot go on without, read the same way and listed apart
  // from its words, so a turn that ended blocked reads as waiting rather than
  // finished and the fence is not said twice. A card it ran into that is still
  // up is one too, whatever it said; a stopped turn waits on none, since the
  // person's Stop takes it off its cards.
  const needs = [
    ...(said === undefined ? [] : needsNamedIn(said)),
    ...(stop ? [] : (await openAsksOf(chatId, sessionId)).map(cardNeed)),
  ];
  // The computer running it marks its own stop.
  if (stop && !(await runsElsewhere(chatId, sessionId))) {
    await markTaskStopped(chatId, sessionId, stop.by);
  }
  // The pages it leaves open, which the chat may show the user.
  const tabs = await openTabsOf(ref);
  // Its agent-browser daemons, which would otherwise idle out on their own
  // clock; a later `instrument task send` starts them again.
  void closeAgentBrowserSessionsForSessions([sessionId]).catch(
    getWorkspaceConfig().captureException,
  );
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

  const usage = await getUsageSummary(chatId, { sessionId });
  // The task works in the chat's folder with the chat's folders, so what it
  // said names every path the way the chat reads it.
  const receipt = said;
  // What the task said it made, read from the whole receipt before the
  // ceiling cuts it: the fence is the receipt's last lines, and a long
  // receipt would otherwise lose it. The note carries the receipt itself;
  // this is for the card, which draws the files as chips.
  const files = receipt === undefined ? [] : filesNamedIn(receipt);
  const summary =
    receipt === undefined
      ? undefined
      : cutForNote(
          needs.length > 0 ? withoutNeedsFences(receipt) : receipt,
          WAKE_SUMMARY_MAX_LENGTH,
        );
  // The chat's own questions still up, which a task's words may misstate.
  const chatSessionOf = sessionOfChat(chatId);
  const chatQuestions =
    chatSessionOf === undefined
      ? []
      : (await openAsksOf(chatId, chatSessionOf)).flatMap((ask) =>
          ask.kind === "question" ? [ask.question] : [],
        );
  const event: TaskEvent = {
    activeMs: usage.activeMs,
    ...(chatQuestions.length > 0 ? { chatQuestions } : {}),
    ...(ending
      ? {
          ended:
            stop?.by === "person"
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
    ...(stop?.by === "person" ? { stoppedBy: stop.by } : {}),
    summary,
    sessionId,
    ...(tabs.length > 0 ? { tabs } : {}),
    title: task.title,
    tokens: usage.inputTokens + usage.outputTokens,
  };
  if (stop?.by === "person") {
    const chatSessionId = sessionOfChat(chatId);
    if (chatSessionId !== undefined) {
      await saveNote(chatId, chatSessionId, {
        data: { events: [event] },
        type: "data-taskEvent",
      });
    }
    return;
  }
  schedule(chatId, event, workspaceRef);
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

/** A card's kind and what it names, in the chat's spelling of a folder. */
export function cardNamed(card: Ask): string {
  if (card.kind === "question") {
    return `question: ${card.question}`;
  }
  if (card.kind === "sign-in") {
    return `sign-in: ${card.apps.map((app) => app.name).join(", ")}`;
  }
  if (card.kind === "pick") {
    return `${card.of} to choose: ${card.what}`;
  }
  if (card.kind === "print") {
    return `print: ${shellPath(card.file)}`;
  }
  if (card.kind === "run") {
    return `run: ${card.command}`;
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
  workspaceRef: WorkspaceActorRef,
  by: Extract<Stopper, "agent" | "person">,
): Promise<void> {
  await onSessionDone(
    { id: chatId, notice: { by, wakesChat: by === "person" }, sessionId },
    workspaceRef,
  );
}

/**
 * Wakes a chat once its task has ended, after the chat's own
 * `instrument task stop` gave up waiting to see it go idle: that stop wakes
 * nothing as the turn ends, and its result says the chat will be told.
 */
export function wakeChatOnceStopped(
  task: ChatTask,
  workspaceRef: WorkspaceActorRef,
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
      workspaceRef,
    );
  if (!isWorking(task.chatId, task.id)) {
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

function schedule(
  chatId: ChatId,
  event: TaskEvent,
  workspaceRef: WorkspaceActorRef,
) {
  void enqueueWake({
    chatId,
    debounceMs: WAKE_DEBOUNCE_MS,
    key: "tasks",
    merge: mergeTaskEvents,
    part: { data: { events: [event] }, type: "data-taskEvent" },
    workspaceRef,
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
  return { data: { events: [...events.values()] }, type: "data-taskEvent" };
}

/**
 * The window's tabs a task drove that are still open, by the id `tab` takes,
 * the latest first: a result the task left on a page is in one of these,
 * and nowhere in the task's own transcript.
 */
export async function openTabsOf({
  sessionId,
  chatId,
}: {
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<NonNullable<TaskEvent["tabs"]>> {
  const { browser } = getWorkspaceConfig();
  const tabs: NonNullable<TaskEvent["tabs"]> = [];
  const acted = tabsActedInBy(sessionId);
  // Each tab by the page drawing it now.
  const listed = acted.length === 0 ? undefined : await chatPageTabs(chatId);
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
