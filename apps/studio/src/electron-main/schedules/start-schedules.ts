import {
  type ChatId,
  type DeviceId,
  type RunUnderWay,
} from "@instrument-org/workspace/electron";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { powerMonitor, powerSaveBlocker } from "electron";
import ms from "ms";

import { notifyRunStalled } from "../lib/agent-completion-notifications";
import { captureServerException } from "../lib/capture-server-exception";
import { createScopedLogger } from "../lib/electron-logger";
import { type AgentReader } from "../lib/follow-agent";
import { postToHost } from "../lib/tell-host";
import {
  hostClientNow,
  isWorkspaceNotStarted,
} from "../lib/workspace-host-client";
import { noteScheduledChats } from "../tray/keeps-running";
import { listChatFromPhone } from "../windows/app-window";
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

/** How long a start that failed in a run of the host still up waits to be made again. */
const START_AGAIN_MS = ms("1 minute");

/** Runs a run of the host process that ended had under way, by chat, for the next run's scheduler to take up. */
const cutOff = new Map<ChatId, RunUnderWay>();
/** The power-save blocker held while any run is under way. */
let blocker: number | undefined;

/** Holds the computer awake while any run is under way. */
function holdAwakeFor(underWay: readonly RunUnderWay[]): void {
  if (underWay.length > 0 && blocker === undefined) {
    blocker = powerSaveBlocker.start("prevent-app-suspension");
  } else if (underWay.length === 0 && blocker !== undefined) {
    powerSaveBlocker.stop(blocker);
    blocker = undefined;
  }
}

/**
 * Starts this computer's scheduled chats in each run of the workspace's
 * host process, and answers the reader of what the workspace says of them:
 * it holds the computer awake while a run is under way, until the run of
 * the host process it was under way in ends, and has the next run's
 * scheduler take that run up; tells the person of a run that stalled after
 * every nudge; lists the chat of a run that ended waiting on them in the
 * sidebar; and notes whether the workspace has a scheduled chat, which the
 * app runs in the background for (`noteScheduledChats`). Tells the
 * scheduler when the computer wakes.
 */
export function startSchedules({
  deviceId,
  revealChat,
}: {
  deviceId: DeviceId;
  revealChat: (id: ChatId) => void;
}): AgentReader {
  here = deviceId;
  let anyScheduled: boolean | undefined;

  // Once in each run: the host lets one asked again in the same run be.
  const startScheduler = async (host: HostClient, isAgain = false) => {
    const takenUp = [...cutOff.values()];
    try {
      await host.internal.schedules.start({ cutOff: takenUp, deviceId });
    } catch (error) {
      // Where the run ended under it, the next run's opening starts its own.
      if (!isWorkspaceNotStarted(error)) {
        log.error("Could not start the scheduled chats", error);
        if (!isAgain) {
          captureServerException(error);
        }
        setTimeout(() => {
          void startScheduler(host, true);
        }, START_AGAIN_MS).unref();
      }
      return;
    }
    for (const { chatId } of takenUp) {
      cutOff.delete(chatId);
    }
  };

  powerMonitor.on("resume", () => {
    postToHost({ type: "scheduledChatsResume" });
  });
  return {
    ended: ({ schedules }) => {
      for (const run of schedules.underWay) {
        cutOff.set(run.chatId, run);
      }
      holdAwakeFor([]);
    },
    facts: ({ schedules: { any, underWay } }) => {
      holdAwakeFor(underWay);
      if (any !== "not read" && any !== anyScheduled) {
        anyScheduled = any;
        noteScheduledChats(any);
      }
    },
    news: (news) => {
      if (news.type !== "scheduledRunEnded") {
        return;
      }
      if (news.ended === "stalled") {
        void notifyRunStalled({ id: news.chatId, revealChat });
      } else {
        listChatFromPhone(news.chatId);
      }
    },
    opened: (host) => {
      void startScheduler(host);
    },
    what: "the scheduled chats",
  };
}
