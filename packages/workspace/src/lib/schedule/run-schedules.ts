import { EventPublisher } from "@orpc/server";

import { type WorkspaceActorRef } from "../../machines/workspace";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { chatIsWorking, listChats } from "../chat/chats";
import { enqueueWake } from "../chat/wake-queue";
import { chatSchedule } from "../chat-settings";
import { chatSettles } from "../host-events";
import { readDarkWake } from "../records/device-status-file";
import { recordChanges } from "../record-changes";
import { getWorkspaceConfig } from "../workspace-config";
import { lastScheduledRunDue, lastScheduledRunPart } from "./last-run";
import { scheduledRunVerdict } from "./run-verdict";
import { createScheduler, type RunUnderWay, type Scheduler } from "./scheduler";

/**
 * What main hears of the scheduled runs (`scheduledRunEvents`): the runs
 * under way (`underWay`), whole each time they change, for main to hold the
 * computer awake while there are any and to name the ones a run of the host
 * process that ended cut off; and each run that ended
 * on the person, `stalled` after every nudge, for main to notify of, or
 * `waiting` on them, for main to list its chat in the sidebar.
 */
export type ScheduledRunEvent =
  | { runs: RunUnderWay[]; type: "underWay" }
  | { chatId: ChatId; type: "stalled" | "waiting" };

let scheduler: Scheduler | undefined;
/** The run time each chat's run under way is for, by its chat. */
const underWay = new Map<ChatId, number | undefined>();
const runEvents = new EventPublisher<{ event: ScheduledRunEvent }>();

function runsUnderWay(): RunUnderWay[] {
  return [...underWay].map(([chatId, due]) => ({ chatId, due }));
}

function tellUnderWay(): void {
  runEvents.publish("event", { runs: runsUnderWay(), type: "underWay" });
}

/**
 * Starts running this computer's scheduled chats, as `deviceId`, for as
 * long as the workspace runs (`createScheduler`), once: every schedule read
 * at start, the runs of `cutOff` that a run of the host process that ended
 * had under way taken up, each chat's read again when its settings change, and each
 * run's turn started through the wake queue with a `scheduledRun` part.
 */
export function startScheduler({
  cutOff,
  deviceId,
  workspaceRef,
}: {
  cutOff: readonly RunUnderWay[];
  deviceId: DeviceId;
  workspaceRef: WorkspaceActorRef;
}): void {
  if (scheduler) {
    return;
  }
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
    holdAwake: ({ chatId, due }) => {
      underWay.set(chatId, due);
      tellUnderWay();
      return () => {
        underWay.delete(chatId);
        tellUnderWay();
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
    lastRunPart: lastScheduledRunPart,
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
                log(`Could not read ${chat.id}'s schedule: ${String(error)}`);
                return undefined;
              }),
            ),
        )
      ).filter((chat) => chat !== undefined),
    log,
    memoryLow: async () => {
      const level = await getWorkspaceConfig()
        .browser.memoryLevel?.()
        .catch(() => "normal" as const);
      return level !== undefined && level !== "normal";
    },
    notifyStalled: (chatId) => {
      runEvents.publish("event", { chatId, type: "stalled" });
    },
    readSchedule,
    showChat: (chatId) => {
      runEvents.publish("event", { chatId, type: "waiting" });
    },
    startRun: (chatId, part) =>
      enqueueWake({
        chatId,
        part: { data: part, type: "data-scheduledRun" },
        workspaceRef,
      }),
    verdict: async (chatId, isCutOff) =>
      (await scheduledRunVerdict(chatId, { cutOff: isCutOff }))?.verdict,
  });
  scheduler = started;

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
    for await (const settle of chatSettles({})) {
      // Not waited for: a Stop, and other chats' runs, don't wait on a check.
      started.settled(settle.id, settle.by).catch((error: unknown) => {
        log(`Could not settle ${settle.id}'s run: ${String(error)}`);
      });
    }
  })();
  started.start(cutOff).catch((error: unknown) => {
    log(`Could not start the scheduler: ${String(error)}`);
  });
}

/** The computer woke: the scheduler looks at every schedule at once, where it runs. */
export function wakeScheduler(): void {
  void scheduler?.woke();
}

/** The person's Run Now, which says whether a run started; none before the scheduler starts. */
export async function runScheduledChatNow(chatId: ChatId): Promise<boolean> {
  return (await scheduler?.runNow(chatId)) ?? false;
}

/**
 * The scheduled runs as main hears of them (`ScheduledRunEvent`): the
 * runs under way as they are now, then each change and each
 * run that ended on the person, until `signal` aborts. Heard from the call
 * on, so nothing told after it is missed.
 */
export function scheduledRunEvents(
  signal: AbortSignal | undefined,
): AsyncGenerator<ScheduledRunEvent> {
  const now: ScheduledRunEvent = { runs: runsUnderWay(), type: "underWay" };
  const heard = runEvents.subscribe("event", { signal });
  return (async function* () {
    yield now;
    yield* heard;
  })();
}
