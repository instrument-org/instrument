import { readModelURI } from "@instrument-org/ai-gateway/client";

import { publisher } from "../../rpc/publisher";
import { type WorkspaceServices } from "../workspace-services";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { chatIsWorking, listChats, markChatUnread } from "../chat/chats";
import { hasAwakeTurnElsewhere } from "../chat/open-elsewhere";
import { enqueueWake } from "../chat/wake-queue";
import { openAsks } from "../chat/open-asks";
import { chatModelURI, chatSchedule } from "../chat-settings";
import { chatRecords } from "../records/chat-records";
import { readDarkWake } from "../records/device-status-file";
import { runningDevicesFolder } from "../local-records/held-copies";
import { recordChanges } from "../record-changes";
import { sessionOfChat } from "../record-folders";
import { tellApp, tellAppOnceListening } from "../agent-news";
import { report } from "../reporter";
import {
  lastScheduledRun,
  lastScheduledRunDue,
  lastScheduledRunPart,
  scheduledRunAtClose,
} from "./last-run";
import { whileReplyChecked } from "../chat/reply-under-check";
import { scheduledRunEnd } from "./run-verdict";
import { noteRunUnderWay, runsChanged } from "./runs-under-way";
import { createScheduler, type RunUnderWay, type Scheduler } from "./scheduler";
import { tellOfMissedRun } from "./missed-notice";
import { otherInstall, takeOverSchedule } from "./other-install";
import { keepSkippedRuns, skippedRuns } from "./skipped-runs";
import { type UnfinishedRun } from "./unfinished-run";

let scheduler: Scheduler | undefined;
/** The scheduler's start, which has taken up the runs it was given once it settles; none after one that failed. */
let starting: Promise<void> | undefined;
/** Whether that start went through, so the scheduler has every schedule. */
let hasStarted = false;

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
  starting = scheduler.start(cutOff, closedOn).then(
    () => {
      hasStarted = true;
      runsChanged();
    },
    (error: unknown) => {
      starting = undefined;
      throw error;
    },
  );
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
      ? {
          chatId,
          schedule: read.schedule,
          setAt: read.at.getTime(),
          archivedSpans: read.archivedSpans.map(({ from, to }) => ({
            from: from.getTime(),
            to: to.getTime(),
          })),
        }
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
    isAsking: async (chatId) => (await openAsks(chatId)).length > 0,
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
    keepSkipped: async (through) => {
      await keepSkippedRuns(through);
      publisher.publish("dismissal.changed", null);
    },
    lastRun: async (chatId) => {
      const lastRun = await lastScheduledRun(chatId, () =>
        chatIsWorking(services.workspace, chatId),
      );
      const { stopped } = lastRun;
      // No reply says what a run was to use that never reached its model.
      const provider =
        stopped?.refusal === "model"
          ? await chatProvider(services, chatId)
          : undefined;
      return provider && stopped
        ? { ...lastRun, stopped: { ...stopped, provider } }
        : lastRun;
    },
    lastRunDue: lastScheduledRunDue,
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
    otherInstall: (device, settledMs) =>
      otherInstall({
        device,
        deviceId,
        devicesDir: runningDevicesFolder().devicesDir,
        settledMs,
      }),
    readSchedule,
    runAtClose: scheduledRunAtClose,
    showChat: (chatId) => {
      tellApp({ chatId, ended: "waiting", type: "scheduledRunEnded" });
    },
    skipped: skippedRuns,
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
    takeOver: async (chatId, from) => {
      if (await takeOverSchedule({ chatId, deviceId, from })) {
        log(
          `${chatId} runs here (${deviceId}): ${from} is another install on this computer and isn't running`,
        );
      }
    },
    tellMissedElsewhere: (chatId, missed, runsOn) =>
      tellOfMissedRun({
        chatId,
        deviceId,
        devicesDir: runningDevicesFolder().devicesDir,
        missed,
        runsOn,
      }),
    unfinishedRunsChanged: () => {
      publisher.publish("schedule.unfinishedRuns", null);
    },
    waitingRunsChanged: runsChanged,
  });

  void (async () => {
    for await (const changes of recordChanges(undefined, { live: true })) {
      for (const change of changes) {
        if (change.kind === "removed") {
          started.chatRemoved(change.id);
        } else if (change.kind === "session" && change.live !== true) {
          void started.scheduleChanged(change.id);
        } else if (change.kind === "messages") {
          started.wrote(change.id, change.live === true);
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

/** Every chat with a run that didn't finish and waits on the person (`Scheduler.unfinishedRuns`); none before the scheduler starts. */
export async function unfinishedRuns(): Promise<UnfinishedRun[]> {
  return (await scheduler?.unfinishedRuns()) ?? [];
}

/** Whether a scheduled run is under way or owed here (`Scheduler.hasRunOwed`); not before the scheduler starts. */
export async function hasScheduledRunOwed(): Promise<boolean> {
  return (await scheduler?.hasRunOwed()) ?? false;
}

/** The chats whose run has come here and not begun (`Scheduler.waitingRuns`); not read before the scheduler has started. */
export function scheduledRunsWaiting(): "not read" | ChatId[] {
  return scheduler && hasStarted ? scheduler.waitingRuns() : "not read";
}

/**
 * Whether what the workspace's folder has of other computers may be behind, as
 * for a minute after a launch or a sleep (`Scheduler.isCatchingUp`), when an
 * awake one still reads as it stood before. So before the scheduler starts.
 */
export function mayOtherComputersBeBehind(): boolean {
  return !scheduler || !hasStarted || scheduler.isCatchingUp();
}

/** Runs what these chats didn't finish, as the person asked (`Scheduler.runMissed`). */
export async function runMissedRuns(chatIds: readonly ChatId[]): Promise<void> {
  await scheduler?.runMissed(chatIds);
}

/** Leaves what these chats didn't finish, as the person asked (`Scheduler.skipUnfinished`). */
export async function skipUnfinishedRuns(
  chatIds: readonly ChatId[],
): Promise<void> {
  await scheduler?.skipUnfinished(chatIds);
}

/** The connection the chat's model is on, by its address, whether or not it is there. */
async function chatProvider(services: WorkspaceServices, chatId: ChatId) {
  const uri = await chatModelURI(services.models, chatId);
  const named = uri && readModelURI(uri);
  return named && { id: named.providerConfigId, type: named.provider };
}
