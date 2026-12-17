// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { NEW_TAB_HREF } from "@/shared/window/window-tab";
import { focusHomeIn } from "@/client/lib/keyboard-home";
import { setPagePool } from "@/client/lib/page-keyboard";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";

import { runWindowCommand } from "./use-window-commands";
import { tabsChangeAtom, windowTabsAtom } from "./window-tabs";

const store = getDefaultStore();

// A page typed into a new tab goes on in that tab, under the tab's id, with
// a guest of its own: the side hands the keyboard to that guest.
it("hands the keyboard to the guest of a page opened in a new tab's place", async () => {
  await renderAppWindow();
  runWindowCommand("newTab");
  await settled();
  const newTab = store
    .get(windowTabsAtom)
    .tabs.findLast((tab) => tab.kind === "screen" && tab.href === NEW_TAB_HREF);
  if (!newTab) {
    throw new TypeError("no new tab");
  }
  const page = StoreId.newTabId();
  store.set(tabsChangeAtom, {
    args: [
      {
        behind: false,
        newTab: false,
        page: { id: page, openedAt: Date.now(), url: "https://example.com/" },
        replacing: newTab,
        show: true,
      },
    ],
    op: "openPageTab",
  });
  await settled();
  const side = document.querySelector<HTMLElement>(
    "[data-group-up] [data-group-side]",
  );
  if (!side) {
    throw new TypeError("no side");
  }
  // The page's guest, as the pool would hold it.
  const guest = document.createElement("div");
  guest.tabIndex = -1;
  document.body.append(guest);
  const target = browserTargetOf(page);
  setPagePool({
    count: () => 1,
    guestOf: (each) => (each === target ? guest : undefined),
    guests: () => [[target, guest]],
    isShownInSlot: (each) => each === target,
    readyGuestOf: (each) => (each === target ? guest : undefined),
  });
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }

  focusHomeIn(side);

  await expect.poll(() => document.activeElement).toBe(guest);
});
