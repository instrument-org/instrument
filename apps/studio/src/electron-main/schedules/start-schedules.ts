import {
  isUpdateMemoriesChat,
  type RunUnderWay,
} from "@instrument-org/workspace/chats";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type ChatId } from "@instrument-org/workspace/schemas";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { powerMonitor } from "electron";
import ms from "ms";
import { isEqual, unique } from "radashi";

import { captureServerException } from "../lib/capture-server-exception";
import { type KnownFacts } from "../lib/agent-facts";
import { createScopedLogger } from "../lib/electron-logger";
import { type AgentReader } from "../lib/follow-agent";
import { postToHost } from "../lib/tell-host";
import {
  hostClientNow,
  isWorkspaceNotStarted,
} from "../lib/workspace-host-client";
import {
  readScheduledRunsUnderWay,
  writeScheduledRunsUnderWay,
} from "../stores/workspace/state";
import { noteScheduledForIntros } from "../lib/upgrade-intros";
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

/**
 * How long after the scheduler answers that it started main counts again
 * whether anything is scheduled: a run it took up is in the facts, which
 * come beside that answer.
 */
const FACTS_WAIT_MS = ms("1 second");

/** Runs a run of the host process that ended had under way, by chat, for the next run's scheduler to take up. */
const cutOff = new Map<ChatId, RunUnderWay>();

/** The runs under way as the app last closed, by a quit or a crash, until a scheduler has told the person of them. */
let closedOn: RunUnderWay[] = [];

/**
 * Starts this computer's scheduled chats in each run of the workspace's
 * host process, and answers the reader of what the workspace says of them:
 * it has the scheduler of the host's next run take up a run the last one
 * ended with; keeps the runs under way for the next launch, whose first
 * scheduler tells the person of those the app closed on and takes up none;
 * lists the chat of a run that ended waiting on them in the sidebar; and
 * notes whether this computer has a scheduled chat to run or a scheduled run
 * waiting or under way, which the app runs in the background for (`noteScheduledChats`).
 * Tells the scheduler when the computer wakes.
 */
export function startSchedules({
  deviceId,
}: {
  deviceId: DeviceId;
}): AgentReader {
  here = deviceId;
  /** Whether anything was scheduled on any computer, and here, as last noted. */
  const noted: Record<"any" | "here", boolean | undefined> = {
    any: undefined,
    here: undefined,
  };
  let last: KnownFacts["schedules"] = {
    any: "not read",
    here: "not read",
    underWay: [],
    waiting: "not read",
  };
  closedOn = readScheduledRunsUnderWay();
  let kept = closedOn;

  /** Keeps every run the app would close on now, for the next launch to tell of. */
  const keepUnderWay = () => {
    // A run the host process ended with is among the last facts too.
    const runs = unique(
      [...closedOn, ...cutOff.values(), ...last.underWay],
      ({ chatId }) => chatId,
    ).map(({ chatId, due }) => ({ chatId, ...(due !== undefined && { due }) }));
    if (!isEqual(runs, kept)) {
      kept = runs;
      writeScheduledRunsUnderWay(runs);
    }
  };

  const noteScheduled = () => {
    // A one-off has no run to come from the moment its only one is due,
    // whether that waits to start or is under way, and a run the last host
    // process ended with is taken up by this one. One of Update memories is
    // any chat at work, which the app doesn't stay for.
    const { waiting } = last;
    const hasRun = [
      ...last.underWay.map(({ chatId }) => chatId),
      ...(waiting === "not read" ? [] : waiting),
      ...cutOff.keys(),
    ].some((chatId) => !isUpdateMemoriesChat(chatId));
    const known = (has: "not read" | boolean) =>
      hasRun || has === true
        ? true
        : has === "not read" || waiting === "not read"
          ? undefined
          : false;
    const hasHere = known(last.here);
    if (hasHere !== undefined && hasHere !== noted.here) {
      noted.here = hasHere;
      noteScheduledChats(hasHere);
    }
    const hasAny = known(last.any);
    if (hasAny !== undefined && hasAny !== noted.any) {
      noted.any = hasAny;
      noteScheduledForIntros(hasAny);
    }
  };

  // Once in each run: the host lets one asked again in the same run be.
  const startScheduler = async (host: HostClient, isAgain = false) => {
    const takenUp = [...cutOff.values()];
    try {
      await host.internal.schedules.start({
        closedOn,
        cutOff: takenUp,
        deviceId,
      });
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
    closedOn = [];
    keepUnderWay();
    // No facts follow for one it did not take up, as where its chat is gone.
    if (takenUp.length > 0) {
      setTimeout(noteScheduled, FACTS_WAIT_MS).unref();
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
    },
    facts: ({ schedules }) => {
      last = schedules;
      keepUnderWay();
      noteScheduled();
    },
    news: (news) => {
      if (news.type === "scheduledRunEnded" && news.ended === "waiting") {
        listChatFromPhone(news.chatId);
      }
    },
    opened: (host) => {
      void startScheduler(host);
    },
    what: "the scheduled chats",
  };
}
