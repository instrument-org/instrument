import { type BrowserConfig, type WorkspaceConfig } from "../../../types";
import { notServedYet } from "../not-served-yet";

/** What main knows of each in-app browser view that the host reads synchronously (S2-browser-mirror). */
export type BrowserState = Record<never, never>;

/** The browser's synchronous reads, which the host answers from its copy of main's state. */
export type BrowserReadName =
  | "getTargetAddress"
  | "getTargetMeta"
  | "guestCost"
  | "isGuestAsleep"
  | "isGuestBusy"
  | "isGuestEdited"
  | "pageTabCount"
  | "personInputAt"
  | "tabsWithSoundNews";

/** `BrowserState` read from a config's own functions, as main or a test has it. */
export function browserStateOf(_config: WorkspaceConfig): BrowserState {
  return {};
}

/** The browser's synchronous reads, answered from `state` (S2-browser-mirror). */
export function browserReads(_state: {
  current(): BrowserState;
}): Pick<BrowserConfig, BrowserReadName> {
  return {
    getTargetAddress: notServedYet("browser.getTargetAddress"),
    getTargetMeta: notServedYet("browser.getTargetMeta"),
    guestCost: notServedYet("browser.guestCost"),
    isGuestAsleep: notServedYet("browser.isGuestAsleep"),
    isGuestBusy: notServedYet("browser.isGuestBusy"),
    isGuestEdited: notServedYet("browser.isGuestEdited"),
    pageTabCount: notServedYet("browser.pageTabCount"),
    personInputAt: notServedYet("browser.personInputAt"),
    tabsWithSoundNews: notServedYet("browser.tabsWithSoundNews"),
  };
}
