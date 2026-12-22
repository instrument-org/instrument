import {
  type ChatId,
  type DeviceId,
  type WorkspaceActorRef,
  chatIsWorking,
  chatSchedule,
  chatSettles,
  enqueueWake,
  lastScheduledRunDue,
  listChats,
  readDarkWake,
  recordChanges,
  scheduledRunVerdict,
} from "@instrument-org/workspace/electron";
import { powerMonitor, powerSaveBlocker } from "electron";

import { readMemoryLevel } from "../browser-view/memory-level";
import { notifyRunStalled } from "../lib/agent-completion-notifications";
import { createScopedLogger } from "../lib/electron-logger";
import { getWorkspaceFeatures } from "../stores/workspace/preferences";
import { listChatFromPhone } from "../windows/app-window";
import { answerRunsUnderWay } from "./runs-under-way";
import { countScheduledHere } from "./scheduled-here";
import { createScheduler, type Scheduler } from "./scheduler";

const log = createScopedLogger("schedules");

let scheduler: Scheduler | undefined;
let here: DeviceId | undefined;

/**
 * How many scheduled chats a quit stops: this computer's with a run still
 * to come, while scheduled chats are switched on. None before they start,
 * and none when the chats can't be read, so a count never holds up a quit.
 */
export async function scheduledChatsQuitStops(): Promise<number> {
  if (here === undefined || !getWorkspaceFeatures().scheduled_chats) {
    return 0;
  }
  try {
    return countScheduledHere(await listChats(), here, Date.now());
  } catch (error) {
    log.warn("Could not count the scheduled chats a quit stops", error);
    return 0;
  }
}

/**
 * Starts running this computer's scheduled chats for as long as the app
 * runs (`createScheduler`): every schedule read at start, each chat's read
 * again when its settings change, and each run's turn started through the
 * wake queue with a `scheduledRun` part.
 */
export function startSchedules({
  deviceId,
  revealChat,
  workspaceRef,
}: {
  deviceId: DeviceId;
  revealChat: (id: ChatId) => void;
  workspaceRef: WorkspaceActorRef;
}): void {
  here = deviceId;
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
    enabled: () => getWorkspaceFeatures().scheduled_chats,
    holdAwake: () => {
      const id = powerSaveBlocker.start("prevent-app-suspension");
      return () => {
        powerSaveBlocker.stop(id);
      };
    },
    interrupt: (chatId) => {
      workspaceRef.send({
        type: "stopSessions",
        value: { id: chatId, notice: { by: "app", wakesChat: false } },
      });
    },
    isDarkWake: async () => (await readDarkWake()) === true,
    isTrashed: (chatId) =>
      workspaceRef.getSnapshot().context.chatsBeingTrashed.includes(chatId),
    isWorking: chatIsWorking,
    lastRunDue: lastScheduledRunDue,
    listSchedules: async () =>
      (
        await Promise.all(
          (
            await listChats()
          )
            .filter((chat) => chat.schedule !== undefined)
            .map((chat) =>
              // One chat's unreadable setting doesn't keep the rest from
              // running; its next settings change reads it again.
              readSchedule(chat.id).catch((error: unknown) => {
                log.warn(`Could not read ${chat.id}'s schedule`, error);
                return undefined;
              }),
            ),
        )
      ).filter((chat) => chat !== undefined),
    log: (message) => {
      log.info(message);
    },
    memoryLow: async () =>
      (await readMemoryLevel().catch(() => "normal" as const)) !== "normal",
    notifyStalled: (chatId) => {
      void notifyRunStalled({ id: chatId, revealChat });
    },
    readSchedule,
    showChat: listChatFromPhone,
    startRun: (chatId, part) =>
      enqueueWake({
        chatId,
        part: { data: part, type: "data-scheduledRun" },
        workspaceRef,
      }),
    verdict: async (chatId) => (await scheduledRunVerdict(chatId))?.verdict,
  });
  scheduler = started;
  answerRunsUnderWay((chatId) => started.isRunning(chatId));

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
  void (async () => {
    for await (const settle of chatSettles()) {
      // Not waited for: a Stop, and other chats' runs, don't wait on a check.
      started.settled(settle.id, settle.by).catch((error: unknown) => {
        log.warn(`Could not settle ${settle.id}'s run`, error);
      });
    }
  })();
  powerMonitor.on("resume", () => {
    void started.woke();
  });
  started.start().catch((error: unknown) => {
    log.warn("Could not start the scheduler", error);
  });
}

/** The person's Run Now, which says whether a run started. */
export async function runScheduledChatNow(chatId: ChatId): Promise<boolean> {
  return (await scheduler?.runNow(chatId)) ?? false;
}
