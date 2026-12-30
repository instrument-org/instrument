import { publisher } from "@/electron-main/rpc/publisher";
import {
  readMissedRunsClosedAt,
  writeMissedRunsClosedAt,
} from "@/electron-main/stores/workspace/state";

// The one message a launch shows about scheduled runs missed while the app
// was closed: which window shows it, and which runs it may name. The
// workspace says what was missed (`workspace.chats.live.unfinishedRuns`).

/** The window that has the message, by the read it listens on. */
let holder: symbol | undefined;

/** Whether the person answered the message this launch, which shows one. */
let isAnswered = false;

/** What a window that has the message may name: only runs missed after `after`, in epoch ms. */
export interface MissedRunsOffer {
  after: number;
}

/** The message for the window that asks as `window`, or null where another has it or it was answered. */
export function missedRunsOfferFor(window: symbol): MissedRunsOffer | null {
  if (isAnswered) {
    return null;
  }
  holder ??= window;
  return holder === window ? { after: readMissedRunsClosedAt() } : null;
}

/** The window went, so the next one that asks has the message. */
export function releaseMissedRunsOffer(window: symbol): void {
  if (holder === window) {
    holder = undefined;
    publisher.publish("missedRuns.offer", null);
  }
}

/**
 * The person answered the message: `run` starts what it named, and `close`,
 * which is closing it or opening the Scheduled chats page to them, keeps
 * every run missed by this launch from being offered again.
 */
export function answerMissedRuns(answer: "close" | "run"): void {
  isAnswered = true;
  if (answer === "close") {
    writeMissedRunsClosedAt(performance.timeOrigin);
  }
  publisher.publish("missedRuns.offer", null);
}
