import {
  type ChatId,
  type DeviceId,
  type RunUnderWay,
} from "@instrument-org/workspace/electron";
import { powerMonitor, powerSaveBlocker } from "electron";

import { notifyRunStalled } from "../lib/agent-completion-notifications";
import { createScopedLogger } from "../lib/electron-logger";
import { followHost } from "../lib/follow-host";
import { postToHost } from "../lib/tell-host";
import {
  hostClient,
  hostClientNow,
  isWorkspaceNotStarted,
} from "../lib/workspace-host-client";
import { onHostEnd } from "../lib/workspace-host-runs";
import { noteScheduledChats } from "../tray/keeps-running";
import { listChatFromPhone } from "../windows/app-window";
import { answerRunsUnderWay } from "./runs-under-way";
import { countScheduledHere } from "./scheduled-here";

const log = createScopedLogger("schedules");

let here: DeviceId | undefined;

/**
 * How many scheduled chats a quit stops: this computer's with a run still
 * to come. None before they start, none while no run of the host process
 * has started (a quit while the host starts, or between its runs), which
 * is not waited for, and none when the chats can't be read before `signal`
 * aborts, so a count never holds up a quit.
 */
export async function scheduledChatsQuitStops(
  signal: AbortSignal,
): Promise<number> {
  if (here === undefined) {
    return 0;
  }
  try {
    return countScheduledHere(
      await hostClientNow().internal.schedules.listChats(undefined, {
        signal,
      }),
      here,
      Date.now(),
    );
  } catch (error) {
    if (!isWorkspaceNotStarted(error)) {
      log.warn("Could not count the scheduled chats a quit stops", error);
    }
    return 0;
  }
}

/**
 * The chats with a scheduled run under way, as the workspace last said,
 * kept through a lost stream until its run of the host process ends: a
 * crash can close the run's ports before its end is told, and the notice of
 * the turns it cut off reads which were scheduled runs.
 */
let underWay: ReadonlySet<ChatId> = new Set();
/**
 * The runs the current run of the host process last said were under way,
 * which a lost stream leaves as they were: the runs cut off when that run
 * ends.
 */
let underWayInRun: readonly RunUnderWay[] = [];
/** Runs a run of the host process that ended had under way, by chat, for the next run's scheduler to take up. */
const cutOff = new Map<ChatId, RunUnderWay>();
/** The power-save blocker held while any run is under way. */
let blocker: number | undefined;

/** Keeps the chats with a run under way, and holds the computer awake while there are any. */
function noteRunsUnderWay(chatIds: readonly ChatId[]): void {
  underWay = new Set(chatIds);
  if (underWay.size > 0 && blocker === undefined) {
    blocker = powerSaveBlocker.start("prevent-app-suspension");
  } else if (underWay.size === 0 && blocker !== undefined) {
    powerSaveBlocker.stop(blocker);
    blocker = undefined;
  }
}

/**
 * Starts the workspace's scheduler of this computer's scheduled chats in
 * each of its runs, and follows what it says of them: holds the computer
 * awake while a run is under way, until the run of the workspace's host
 * process it was under way in ends, and has the next run's scheduler take
 * that run up; tells the person of a run that stalled
 * after every nudge; lists the chat of a run that ended waiting on them in
 * the sidebar; and tells the scheduler when the computer wakes. Follows
 * whether the workspace has a scheduled chat, which the app runs in the
 * background for (`noteScheduledChats`).
 */
export function startSchedules({
  deviceId,
  revealChat,
}: {
  deviceId: DeviceId;
  revealChat: (id: ChatId) => void;
}): void {
  here = deviceId;
  answerRunsUnderWay((chatId) => underWay.has(chatId));
  followHost(
    async (host, signal) => {
      // Followed before the start, so nothing the scheduler says is missed.
      const runs = await host.internal.schedules.runs(undefined, { signal });
      const takenUp = [...cutOff.values()];
      await host.internal.schedules.start({ cutOff: takenUp, deviceId });
      for (const { chatId } of takenUp) {
        cutOff.delete(chatId);
      }
      return runs;
    },
    {
      each: (told) => {
        if (told.type === "underWay") {
          underWayInRun = told.runs;
          noteRunsUnderWay(told.runs.map(({ chatId }) => chatId));
        } else if (told.type === "stalled") {
          void notifyRunStalled({ id: told.chatId, revealChat });
        } else {
          listChatFromPhone(told.chatId);
        }
      },
      what: "the scheduled runs",
    },
  );
  followHost(
    (host, signal) =>
      host.internal.schedules.liveHasScheduledChats(undefined, { signal }),
    { each: noteScheduledChats, what: "whether any chat is scheduled" },
  );
  // A run under way in a run of the host process that ended is over there,
  // and the next run's scheduler takes it up.
  onHostEnd(() => {
    for (const run of underWayInRun) {
      cutOff.set(run.chatId, run);
    }
    underWayInRun = [];
    noteRunsUnderWay([]);
  });
  powerMonitor.on("resume", () => {
    postToHost({ type: "scheduledChatsResume" });
  });
}

/** The person's Run Now, which says whether a run started. */
export async function runScheduledChatNow(chatId: ChatId): Promise<boolean> {
  return await hostClient().internal.schedules.runNow({ chatId });
}
