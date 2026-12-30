import { publisher } from "../../rpc/publisher";
import { type WorkspaceServices } from "../workspace-services";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { chatIsWorking, listChats, markChatUnread } from "../chat/chats";
import { hasAwakeTurnElsewhere } from "../chat/open-elsewhere";
import { enqueueWake } from "../chat/wake-queue";
import { chatSchedule } from "../chat-settings";
import { chatRecords } from "../records/chat-records";
import { readDarkWake } from "../records/device-status-file";
import { recordChanges } from "../record-changes";
import { sessionOfChat } from "../record-folders";
import { tellApp, tellAppOnceListening } from "../agent-news";
import { report } from "../reporter";
import { workspacePlaces } from "../workspace-places";
import {
  lastScheduledRunDue,
  lastScheduledRunOver,
  lastScheduledRunPart,
  scheduledRunAtClose,
} from "./last-run";
import { whileReplyChecked } from "../chat/reply-under-check";
import { missedElsewhereCount } from "./missed-runs";
import { scheduledRunEnd } from "./run-verdict";
import { noteRunUnderWay } from "./runs-under-way";
import {
  createScheduler,
  type MissedChatRuns,
  type RunUnderWay,
  type Scheduler,
} from "./scheduler";

let scheduler: Scheduler | undefined;
/** The scheduler's start, which has taken up the runs it was given once it settles; none after one that failed. */
let starting: Promise<void> | undefined;

/**
 * Starts running this computer's scheduled chats, as `deviceId`, for as
 * long as the workspace runs (`createScheduler`), once: every schedule read
 * at start, the runs of `cutOff` that a run of the host process that ended
 * had under way taken up and those of `closedOn`, under way as the app last
 * closed, told of, each chat's read again when its settings change, and each
 * run's turn started through the wake queue with a `scheduledRun` part.
 * Settles once those runs are taken up, which reads each one's chat. Fails
 * where the chats can't be read, and then starts when asked again.
 */
export function startScheduler({
  closedOn,
  cutOff,
  deviceId,
  services,
}: {
  closedOn: readonly RunUnderWay[];
  cutOff: readonly RunUnderWay[];
  deviceId: DeviceId;
  services: WorkspaceServices;
}): Promise<void> {
  if (starting) {
    return starting;
  }
  scheduler ??= followedScheduler({ deviceId, services });
  starting = scheduler.start(cutOff, closedOn).catch((error: unknown) => {
    starting = undefined;
    throw error;
  });
  return starting;
}

/** This computer's scheduler, which hears each chat change and settle for as long as the workspace runs. */
function followedScheduler({
  deviceId,
  services,
}: {
  deviceId: DeviceId;
  services: WorkspaceServices;
}): Scheduler {
  const log = (message: string) => {
    console.info(`[schedules] ${message}`);
  };
  // An archived chat runs nothing, as every list of scheduled chats has it;
  // unarchiving is a settings change, which reads it again.
  const readSchedule = async (chatId: ChatId) => {
    const read = await chatSchedule(chatId);
    return read && !read.archived
      ? { chatId, schedule: read.schedule, setAt: read.at.getTime() }
      : undefined;
  };
  const started = createScheduler({
    deviceId,
    holdAwake: noteRunUnderWay,
    interrupt: (chatId) => {
      services.workspace.stopSessions({
        id: chatId,
        notice: { by: "app", wakesChat: false },
      });
      void markChatUnread(chatId, { byUser: false }).catch(report);
    },
    isDarkWake: async () => (await readDarkWake()) === true,
    isTrashed: (chatId) =>
      services.workspace.chatsBeingTrashed.includes(chatId),
    isWorking: (chatId) => chatIsWorking(services.workspace, chatId),
    isWorkingElsewhere: async (chatId) => {
      const sessionId = sessionOfChat(chatId);
      return (
        sessionId !== undefined &&
        (await hasAwakeTurnElsewhere(chatId, sessionId))
      );
    },
    lastRunDue: lastScheduledRunDue,
    lastRunOver: lastScheduledRunOver,
    lastRunPart: lastScheduledRunPart,
    launchedAt: chatRecords().launchedAt?.getTime() ?? Date.now(),
    listSchedules: async () =>
      (
        await Promise.all(
          (
            await listChats(services.workspace)
          )
            .filter((chat) => chat.schedule !== undefined)
            .map((chat) =>
              // One chat's unreadable setting doesn't keep the rest from
              // running; its next settings change reads it again.
              readSchedule(chat.id).catch((error: unknown) => {
                log(`Could not read ${chat.id}'s schedule: ${String(error)}`);
                return undefined;
              }),
            ),
        )
      ).filter((chat) => chat !== undefined),
    log,
    memoryLevel: async () =>
      (await services.browser.memoryLevel?.().catch(() => "normal" as const)) ??
      "normal",
    missedRunsChanged: () => {
      publisher.publish("schedule.missedRuns", null);
    },
    notifyCutOffByClosing: (chatId) => {
      void markChatUnread(chatId, { byUser: false }).catch(report);
      tellAppOnceListening({
        chatId,
        ended: "stalled",
        type: "scheduledRunEnded",
      });
    },
    notifyNotStarted: (chatId) => {
      tellApp({ chatId, ended: "notStarted", type: "scheduledRunEnded" });
    },
    notifyStalled: (chatId, refusal) => {
      tellApp({
        chatId,
        ended: "stalled",
        ...(refusal && { refusal }),
        type: "scheduledRunEnded",
      });
    },
    readSchedule,
    runAtClose: scheduledRunAtClose,
    showChat: (chatId) => {
      tellApp({ chatId, ended: "waiting", type: "scheduledRunEnded" });
    },
    startRun: (chatId, part) =>
      enqueueWake({
        chatId,
        part: { data: part, type: "data-scheduledRun" },
        services,
      }),
    runEnd: async (chatId, isCutOff) => {
      const end = await whileReplyChecked(chatId, () =>
        scheduledRunEnd(services.models, chatId),
      );
      log(
        `${chatId}'s run ended ${
          end === undefined
            ? "with no verdict"
            : end.hasNews === false
              ? "done, nothing new"
              : end.verdict
        }`,
      );
      // What a cut-off run started ended with that run of the host process,
      // and nothing is left to report back.
      return isCutOff && end?.verdict === "working"
        ? { verdict: "stalled" }
        : end;
    },
  });

  void (async () => {
    for await (const changes of recordChanges(undefined, { live: true })) {
      for (const change of changes) {
        if (change.kind === "removed") {
          started.chatRemoved(change.id);
        } else if (change.kind === "session" && change.live !== true) {
          void started.scheduleChanged(change.id);
        } else if (change.kind === "messages") {
          started.wrote(change.id);
        }
      }
    }
  })();
  publisher.subscribe("chat.settled", ({ by, id }) => {
    started.settled(id, by).catch((error: unknown) => {
      log(`Could not settle ${id}'s run: ${String(error)}`);
    });
  });
  return started;
}

/** The computer woke: the scheduler looks at every schedule at once, where it runs. */
export function wakeScheduler(): void {
  void scheduler?.woke();
}

/** The person's Run Now, or Run Once on This Computer, which says whether a run started; none before the scheduler starts. */
export async function runScheduledChatNow(chatId: ChatId): Promise<boolean> {
  return (await scheduler?.runNow(chatId)) ?? false;
}

/** Every chat that missed a run while the app was closed (`Scheduler.missedRuns`); none before the scheduler starts. */
export async function chatsWithMissedRuns(): Promise<MissedChatRuns[]> {
  return (await scheduler?.missedRuns()) ?? [];
}

/**
 * How many runs the computer that runs the chat's schedule has missed since
 * the chat last ran anywhere, by the records here (`missedElsewhereCount`).
 * None for a schedule this computer runs, one paused, nor while the folder
 * may be behind, since runs that happened may be on their way.
 */
export async function runsMissedElsewhere(chatId: ChatId): Promise<number> {
  if (!scheduler || scheduler.maySyncBeBehind()) {
    return 0;
  }
  const read = await chatSchedule(chatId);
  if (
    !read ||
    read.archived ||
    read.schedule.paused ||
    read.schedule.runsOn === workspacePlaces().deviceId
  ) {
    return 0;
  }
  const lastRunOver = await lastScheduledRunOver(chatId);
  return missedElsewhereCount({
    after: Math.max(read.at.getTime(), lastRunOver ?? 0),
    now: Date.now(),
    rule: read.schedule.rule,
  });
}

/** Runs what these chats missed while the app was closed, as the person asked (`Scheduler.runMissed`). */
export async function runMissedRuns(chatIds: readonly ChatId[]): Promise<void> {
  await scheduler?.runMissed(chatIds);
}
