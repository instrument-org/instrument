import type { InputEvent } from "electron";

import type { BrowserEntry } from "./entry";
import { type GuestRecord, isTabGuest } from "./guest-registry";

/**
 * How long a click or key press lets a page hand a link to another app, the
 * same few seconds a browser's transient user activation lasts. Long enough
 * for a launch page that loads after the click and fires its `slack://` link
 * on load; short enough that a page left open cannot do it later on its own.
 */
export const USER_INPUT_WINDOW_MS = 5000;

const ACTIVATING_INPUT = new Set<InputEvent["type"]>([
  "gestureTap",
  "keyDown",
  "mouseDown",
  "rawKeyDown",
  "touchStart",
]);

/**
 * Whether an input event is the person using a tab's page, for keeping a tab
 * an agent opened: a click, tap, key press or wheel scroll that is not
 * an agent's (`byAgent`), whose dispatched input arrives as the same events.
 */
export function isPersonUse(type: InputEvent["type"], byAgent: boolean) {
  return !byAgent && (ACTIVATING_INPUT.has(type) || type === "mouseWheel");
}

/**
 * Records a person's click, tap or key press in a guest. `byAgent` is whether
 * the event is an agent's (`agent-input.ts`): its dispatched input reaches
 * the guest as the same events a person's does, and counting it would let a
 * page the agent clicks open apps on the user's computer. Returns whether it
 * counted the input as a person's.
 */
export function noteUserInput(
  record: Pick<GuestRecord, "userInputAt" | "userInputType"> | undefined,
  type: InputEvent["type"],
  byAgent: boolean,
  now = Date.now(),
): boolean {
  if (record && !byAgent && ACTIVATING_INPUT.has(type)) {
    record.userInputAt = now;
    record.userInputType = type;
    return true;
  }
  return false;
}

// When a person last clicked, tapped or pressed a key in each app window's
// own page, by its webContents id.
const inputAtByWindow = new Map<number, number>();

/**
 * Records a person's click, tap or key press in an app window's own page:
 * its chat, sidebar or address field, where a link opened into a tab is
 * clicked. An agent's input reaches a tab's guest and never this page, so
 * all of it is a person's.
 */
export function noteWindowInput(
  hostId: number,
  type: InputEvent["type"],
  now = Date.now(),
) {
  if (ACTIVATING_INPUT.has(type)) {
    inputAtByWindow.set(hostId, now);
  }
}

/** When a person last used the app window's own page, or 0 if never. */
export function lastWindowInputAt(hostId: number | undefined): number {
  return hostId === undefined ? 0 : (inputAtByWindow.get(hostId) ?? 0);
}

/** Drops a closed window's record of input. */
export function forgetWindowInput(hostId: number) {
  inputAtByWindow.delete(hostId);
}

/**
 * Whether a page may offer a link the browser cannot open itself (`slack://`,
 * `zoommtg://`, any scheme an installed app registered) to the app that
 * handles it, which `askToOpenInAnotherApp` then puts to the person. Any
 * scheme goes, but only from a tab's guest and only just after a person used
 * it, or, from a shown tab whose page started loading after the person used
 * the window, while no agent was at work in the tab: a link clicked in a
 * chat opens a launch page that fires its app's link as it loads, before
 * anyone touches the page. A page already open, shown or not, gets nothing
 * from the person typing elsewhere in the window. Electron drops the
 * request's user gesture before the session's permission handler sees it,
 * so these records of input are what stand in for one.
 */
export function mayOpenInAnotherApp(
  record:
    | (Pick<GuestRecord, "documentStartedAt" | "role" | "userInputAt"> & {
        entry: null | Pick<BrowserEntry, "lastAgentCommandAt" | "shown">;
      })
    | undefined,
  windowInputAt: number,
  now = Date.now(),
): boolean {
  if (personJustUsedTab(record, now)) {
    return true;
  }
  return (
    isTabGuest(record) &&
    record?.entry?.shown === true &&
    windowInputAt > 0 &&
    record.documentStartedAt >= windowInputAt &&
    now - windowInputAt <= USER_INPUT_WINDOW_MS &&
    now - record.entry.lastAgentCommandAt > USER_INPUT_WINDOW_MS
  );
}

/**
 * Whether the contents is a tab's guest a person clicked, tapped or typed in
 * within the last {@link USER_INPUT_WINDOW_MS}, by its own record of input.
 */
export function personJustUsedTab(
  record:
    | (Pick<GuestRecord, "role" | "userInputAt"> & {
        entry?: null | object;
      })
    | undefined,
  now = Date.now(),
): boolean {
  return (
    isTabGuest(record) &&
    record !== undefined &&
    record.userInputAt > 0 &&
    now - record.userInputAt <= USER_INPUT_WINDOW_MS
  );
}

/**
 * Whether what a page does on its own right now is an agent's doing: an
 * agent's command was the last thing to use the page, and either it holds the
 * page still (`guarded`, `focus-guard.ts`) or no person used it within the
 * last {@link USER_INPUT_WINDOW_MS}. A page can act on a click seconds later,
 * once a request it made answers, so a command having ended does not make
 * what follows the person's.
 */
export function agentUsedPageLast(
  {
    guarded,
    lastAgentCommandAt,
    userInputAt,
  }: Pick<BrowserEntry, "lastAgentCommandAt"> &
    Pick<GuestRecord, "userInputAt"> & { guarded: boolean },
  now = Date.now(),
): boolean {
  if (userInputAt > lastAgentCommandAt) {
    return false;
  }
  return (
    guarded ||
    (lastAgentCommandAt > userInputAt &&
      now - userInputAt > USER_INPUT_WINDOW_MS)
  );
}
