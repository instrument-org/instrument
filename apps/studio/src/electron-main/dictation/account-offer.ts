import { getNetworkStatus } from "@/electron-main/lib/network-status";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getMachineState } from "@/electron-main/stores/machine/state";
import { type DictationTrouble } from "@/shared/dictation";
import ms from "ms";

/**
 * The offer to dictate with the account, made to someone whose computer is
 * slow to turn recordings into words or can't. It follows a recording that
 * went badly, one of two such in the last few, and an answer is for good.
 */

/** A wait after Done that counts as slow. */
const SLOW_MS = ms("5 seconds");
/** How many of the last recordings are looked at, and how many of them have to have gone the same way. */
const RECENT = 3;
const ENOUGH = 2;
/** One that was closed without an answer is made once more, this much later. */
const SHOWINGS = 2;
const SHOW_AGAIN_MS = ms("7 days");

function offerState() {
  return getMachineState().get("dictationAccountOffer") ?? {};
}

/**
 * Notes how a recording read on this computer went: how long its words took
 * after Done, or that there were none. One canceled while they were waited
 * for only says something once the wait was slow already.
 */
export function noteDictation(
  went: "failed" | { isCanceled?: true; waitMs: number },
): void {
  if (went !== "failed" && went.isCanceled && went.waitMs <= SLOW_MS) {
    return;
  }
  const state = offerState();
  const recent = [...(state.recent ?? [])];
  if (went === "failed") {
    recent.push("failed");
  } else {
    recent.push(went.waitMs > SLOW_MS ? "slow" : "fine");
  }
  getMachineState().set("dictationAccountOffer", {
    ...state,
    recent: recent.slice(-RECENT),
  });
}

/** What is wrong with dictation here, when the account is to be offered for it now. */
export function dueAccountOffer(): DictationTrouble | undefined {
  const { isAnswered, recent = [], shownAt = [] } = offerState();
  const lastShownAt = shownAt.at(-1);
  if (
    isAnswered ||
    shownAt.length >= SHOWINGS ||
    (lastShownAt !== undefined && Date.now() - lastShownAt < SHOW_AGAIN_MS) ||
    getMachinePreferences().get("dictationUsesAccount") ||
    getNetworkStatus() !== "online"
  ) {
    return undefined;
  }
  const last = recent.at(-1);
  return last !== undefined &&
    last !== "fine" &&
    recent.filter((how) => how === last).length >= ENOUGH
    ? last
    : undefined;
}

export function noteAccountOfferShown(): void {
  const state = offerState();
  getMachineState().set("dictationAccountOffer", {
    ...state,
    shownAt: [...(state.shownAt ?? []), Date.now()],
  });
}

/** Where the person wants recordings read, asked by the offer or picked in Settings. */
export function setDictationUsesAccount(usesAccount: boolean): void {
  getMachinePreferences().set("dictationUsesAccount", usesAccount);
  getMachineState().set("dictationAccountOffer", {
    ...offerState(),
    isAnswered: true,
  });
}
