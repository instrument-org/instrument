import { freshTabId } from "@/shared/tab-actions";
import { type RPCOutput } from "@/client/rpc/client";
import { type Tab } from "@/shared/tabs";
import { getDefaultStore } from "jotai";

import { appTabCommand, INBOX_HREF } from "@/shared/window/app-tab-ops";
import { appTabsAtom } from "./app-tabs";
import { showTabCarryView } from "./tab-carry-view";

/**
 * The tab went to another window with its page: this window lets it go, with
 * nothing of its group to clean up, since that window has it.
 */
export function letTabGo(key: string) {
  const store = getDefaultStore();
  const tab = store.get(appTabsAtom).tabs.find((each) => each.id === key);
  if (!tab) {
    return;
  }
  store.set(
    appTabsAtom,
    appTabCommand("removeTab", {
      id: tab.id,
      newTab: { id: freshTabId(), pathname: INBOX_HREF },
    }),
  );
}

/** A tab from another window comes up here, at the place along the strip it was held at. */
export function receiveTab(tab: Tab, index?: number) {
  getDefaultStore().set(
    appTabsAtom,
    appTabCommand("insertTab", {
      ...(index === undefined ? {} : { index }),
      tab,
    }),
  );
}

/** What a window does as a tab's move ends, by a drag let go or from a menu. */
export function settleTabMove(
  key: string,
  end: RPCOutput["window"]["endTabCarry"],
) {
  if (end.kind === "losesTab") {
    letTabGo(key);
  }
  // A window main is giving other tabs hears from main when that is done, and a
  // window closing goes on showing what it shows until it has gone.
  if (end.kind === "none" || end.kind === "losesTab") {
    showTabCarryView({ kind: "row" });
  }
}
