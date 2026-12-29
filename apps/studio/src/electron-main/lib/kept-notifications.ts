import { logger } from "@/electron-main/lib/electron-logger";
import {
  type KeptNotification,
  readKeptNotifications,
  writeKeptNotifications,
} from "@/electron-main/stores/workspace/state";
import { app, Notification } from "electron";
import { setTimeout as sleep } from "node:timers/promises";

import { postQuietNotification } from "./mac-native";

/**
 * The chats' notifications across a quit on macOS, where Electron takes its
 * own out of Notification Center as the app exits. The quit keeps those
 * still up, and the next launch puts back the ones that still stand. Other
 * systems leave them in place, so there this does nothing.
 *
 * They go back through the Mac bridge, straight to Notification Center: one
 * Electron posts has a banner, `silent` or not. They wait while the app is
 * active, when macOS asks the app how to show each and Electron says with a
 * banner.
 */

/** How often, and how many times, the ones put back are looked for in Notification Center. */
const LOOK_AGAIN_MS = 200;
const LOOKS = 5;

/** What a notification does when the person answers it. */
interface Answers {
  /** A press of the button at an index. */
  action?: (index: number) => void;
  click: () => void;
}

/** The ones up now, by id, oldest first, with the listed objects held to hear them. */
const up = new Map<
  string,
  { answers: Answers; heard: Notification[]; one: KeptNotification }
>();
/** The ids of those put back, which Electron does not take away itself. */
const putBack = new Set<string>();
/** The last run's still to put back, once read. */
let waiting: KeptNotification[] | undefined;
let isPuttingBack = false;
let isQuitting = false;

const warn = (message: string, error: unknown) => {
  logger.scope("keptNotifications").warn(message, error);
};

/** Notes a chat's notification that went up, and answers with what notes it gone. */
export function noteNotificationUp(one: KeptNotification, answers: Answers) {
  // A scheduled run's takes the place of the chat's earlier run's.
  waiting = waiting?.filter(
    (other) => !(one.run && other.run && other.chat === one.chat),
  );
  up.set(one.id, { answers, heard: [], one });
  return () => {
    up.delete(one.id);
    putBack.delete(one.id);
  };
}

/**
 * Keeps the notifications still up for the next launch, but for those the
 * person cleared from Notification Center, which macOS says only when asked:
 * all are kept until it answers, so the quit waits for nothing.
 */
export async function keepNotificationsForQuit() {
  if (process.platform !== "darwin") {
    return;
  }
  isQuitting = true;
  const rest = waiting ?? readKeptNotifications();
  const shown = [...up.values()].map(({ one }) => one);
  writeKeptNotifications([...rest, ...shown]);
  if (shown.length === 0) {
    return;
  }
  try {
    const listed = await Notification.getHistory();
    const ids = new Set(listed.map(({ id }) => id));
    writeKeptNotifications([...rest, ...shown.filter(({ id }) => ids.has(id))]);
    Notification.remove([...putBack]);
  } catch (error) {
    warn("Could not read which notifications are still up", error);
  }
}

/** Puts back the last run's that still stand, once each, while the app is not active. */
export async function putNotificationsBack({
  show,
  stands,
}: {
  /** Notes one put back as up (`noteNotificationUp`). */
  show: (one: KeptNotification) => void;
  /** Whether the person still has it to hear of; throws where that can't be read. */
  stands: (one: KeptNotification) => Promise<boolean>;
}) {
  if (process.platform !== "darwin") {
    return;
  }
  waiting ??= readKeptNotifications();
  if (isPuttingBack || waiting.length === 0) {
    return;
  }
  isPuttingBack = true;
  try {
    for (const one of waiting) {
      const isStanding = await stands(one);
      if (isQuitting || app.isActive()) {
        break;
      }
      if (!waiting.includes(one)) {
        continue;
      }
      let isPosted = false;
      if (isStanding) {
        try {
          isPosted = await postQuietNotification(one);
        } catch (error) {
          // It stays among those waiting, for the next time.
          warn("Could not put one of the last run's notifications back", error);
          continue;
        }
      }
      // The quit has written down what waits, this one with it.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- a quit can begin while it is posted
      if (isQuitting) {
        break;
      }
      waiting = waiting.filter((other) => other !== one);
      writeKeptNotifications(waiting);
      if (isPosted) {
        putBack.add(one.id);
        show(one);
      }
    }
  } catch (error) {
    warn("Could not put the last run's notifications back", error);
  }
  await hearListed().catch((error: unknown) => {
    warn("Could not hear the notifications put back", error);
  });
  isPuttingBack = false;
}

/**
 * Hears what is done to the ones put back, once Notification Center lists
 * them. Listing makes a new object for every notification up, those Electron
 * posted too, and any object of one may be told of its click, so all of them
 * listen, held for as long as it is up.
 */
async function hearListed() {
  for (let look = 0; look < LOOKS && putBack.size > 0; look += 1) {
    for (const notification of await Notification.getHistory()) {
      const shown = up.get(notification.id);
      shown?.heard.push(notification);
      notification.once("click", () => shown?.answers.click());
      notification.once("action", ({ actionIndex }) =>
        shown?.answers.action?.(actionIndex),
      );
    }
    if ([...putBack].every((id) => up.get(id)?.heard.length)) {
      return;
    }
    await sleep(LOOK_AGAIN_MS);
  }
}
