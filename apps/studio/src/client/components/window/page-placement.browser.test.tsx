// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { afterEach, expect, it } from "vitest";

import { keptScreensAtom } from "./kept-screens";
import { pagePlacementAtom } from "./page-placement";
import { runWindowCommand } from "./use-window-commands";
import { tabsChangeAtom, windowTabsAtom } from "./window-tabs";

/**
 * Where a window's pages are drawn, watched at every change to the document
 * (as the task that made it ends, before any later task or paint) and at
 * every frame while the window changes under it: the stage stands
 * only in the page element of the side with the keyboard or in the holder,
 * no side's own page is pushed out of its place, and every side with a page
 * up shows a page panel in it, so no frame of a switch is bare.
 */

const store = getDefaultStore();
const stage = () => store.get(pagePlacementAtom).stage;

const sides = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[data-group-up] [data-group-side]",
  ),
];

/** What is wrong with where the pages are drawn now; empty when nothing is. */
function wrongNow(): string[] {
  const wrong: string[] = [];
  const holder = stage().parentElement;
  const stageSide = stage().closest<HTMLElement>("[data-group-side]");
  if (holder && document.body.contains(holder)) {
    if (stageSide && !stageSide.matches("[data-keyboard]")) {
      wrong.push(
        `stage in side ${stageSide.dataset.groupSide} without the keyboard`,
      );
    }
    if (!stageSide && !holder.hidden) {
      wrong.push("stage in no side and not in the holder");
    }
  }
  for (const side of sides()) {
    if (side.dataset.pageTab === undefined) {
      continue;
    }
    const at = side.dataset.groupSide;
    const area = side.querySelector<HTMLElement>("[data-side-page]");
    const panels = [
      ...(area?.querySelectorAll<HTMLElement>("[data-find-surface]") ?? []),
    ].filter((panel) => panel.getBoundingClientRect().height > 0);
    if (!area || panels.length === 0) {
      wrong.push(`side ${at} shows no page`);
      continue;
    }
    const top = area.getBoundingClientRect().top;
    for (const panel of panels) {
      const box = panel.getBoundingClientRect();
      if (box.top - top > 60) {
        wrong.push(
          `side ${at}'s page pushed ${Math.round(box.top - top)} px down`,
        );
      }
    }
  }
  return wrong;
}

/** Watches the window from now until `stop`, at each change and each frame. */
function watch() {
  const seen = new Set<string>();
  const note = () => {
    for (const each of wrongNow()) {
      seen.add(each);
    }
  };
  const changes = new MutationObserver(note);
  changes.observe(document.body, { childList: true, subtree: true });
  let frame = requestAnimationFrame(function loop() {
    note();
    frame = requestAnimationFrame(loop);
  });
  return () => {
    changes.disconnect();
    cancelAnimationFrame(frame);
    return [...seen];
  };
}

let stopWatching: (() => string[]) | undefined;
afterEach(() => {
  stopWatching?.();
  stopWatching = undefined;
});

/** A few frames, for what a change draws after its commit to show. */
async function frames(count = 4) {
  for (let each = 0; each < count; each += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

function chatTabId() {
  const chatTab = store
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.kind === "screen" && tab.href.includes("a-chat"));
  if (!chatTab) {
    throw new TypeError("no chat tab");
  }
  return chatTab.id;
}

function openPageBesideChat(url: string) {
  const id = StoreId.newTabId();
  store.set(tabsChangeAtom, {
    args: [
      {
        ask: { chatTab: chatTabId(), gesture: "click" },
        id,
        openedAt: Date.now(),
        url,
      },
    ],
    op: "openPageBesideChat",
  });
  return id;
}

/** A page opened as a new tab up on one side of the group on screen. */
function openPageOn(side: 0 | 1, url: string) {
  const id = StoreId.newTabId();
  store.set(tabsChangeAtom, {
    args: [
      {
        behind: false,
        newTab: true,
        page: { id, openedAt: Date.now(), url },
        show: true,
        side,
      },
    ],
    op: "openPageTab",
  });
  return id;
}

function selectTab(id: string) {
  store.set(tabsChangeAtom, { args: [id], op: "selectTab" });
}

/** Two sides, each with a page tab up and another page behind it. */
async function twoPageSides() {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  const right = openPageBesideChat("https://example.com/right-a");
  await expect.poll(() => sides().length).toBe(2);
  await settled();
  const rightB = openPageOn(1, "https://example.com/right-b");
  await settled();
  runWindowCommand("focusLeftSide");
  await settled();
  const left = openPageOn(0, "https://example.com/left-a");
  await settled();
  const leftB = openPageOn(0, "https://example.com/left-b");
  await settled();
  await frames();
  expect(wrongNow()).toEqual([]);
  return { left, leftB, right, rightB };
}

it("shows both sides' pages in every frame as the keyboard goes back and forth between two page sides", async () => {
  await twoPageSides();
  stopWatching = watch();
  for (const command of [
    "focusRightSide",
    "focusLeftSide",
    "focusRightSide",
    "focusLeftSide",
  ] as const) {
    runWindowCommand(command);
    await frames();
  }
  await settled();
  expect(stopWatching()).toEqual([]);
});

it("shows both sides' pages in every frame as each side switches its page tab", async () => {
  const { left, leftB, right, rightB } = await twoPageSides();
  stopWatching = watch();
  // The keyboard side's switch moves the stage; the other side's is its own.
  for (const id of [left, leftB, right, rightB]) {
    selectTab(id);
    await frames();
  }
  await settled();
  expect(stopWatching()).toEqual([]);
});

it("keeps the stage with the keyboard and each side's page in place when a chat beside a page takes the keyboard and gives it back", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  stopWatching = watch();
  openPageBesideChat("https://example.com/a");
  await expect.poll(() => sides().length).toBe(2);
  await frames();
  for (const command of [
    "focusLeftSide",
    "focusRightSide",
    "focusLeftSide",
  ] as const) {
    runWindowCommand(command);
    await frames();
  }
  await settled();
  expect(stopWatching()).toEqual([]);
});

it("tells the window nothing as the sides draw again with nothing about them changed, so a change that draws them again on each telling settles", async () => {
  await twoPageSides();
  const placement = store.get(pagePlacementAtom);
  /** Every side draws again on a new list of kept screens, the same screens. */
  const drawSidesAgain = () => {
    store.set(keptScreensAtom, [...store.get(keptScreensAtom)]);
  };
  let told = 0;
  // Each telling draws every side again inside the commit that told it, as
  // anything a reader's render passes on to the sides would.
  const stop = placement.subscribe(() => {
    told += 1;
    if (told < 200) {
      drawSidesAgain();
    }
  });
  drawSidesAgain();
  await settled();
  stop();
  expect(told).toBe(0);
  expect(wrongNow()).toEqual([]);
});
