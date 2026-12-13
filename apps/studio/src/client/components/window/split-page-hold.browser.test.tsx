// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { MotionGlobalConfig } from "motion/react";
import { flushSync } from "react-dom";
import { afterEach, expect, it, onTestFinished } from "vitest";

import { runWindowCommand } from "./use-window-commands";
import { WINDOW_CARD_GAP } from "./window-frame";
import { tabsChangeAtom, windowTabsAtom } from "./window-tabs";

afterEach(() => {
  MotionGlobalConfig.skipAnimations = true;
});

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

/** Waits for a side's opening or closing to land and the page beside it to be let go. */
async function landed(page: HTMLElement, sides: number) {
  await expect
    .poll(() => [
      document.querySelectorAll("[data-group-up] [data-group-side]").length,
      document.querySelector("[data-side-empty]"),
      page.style.width,
    ])
    .toEqual([sides, null, ""]);
  await nextFrame();
}

it("lays the side that stays out once as a side opens beside it, and once as it closes", async () => {
  await renderAppWindow();
  runWindowCommand("newTab");
  await settled();
  // The side's own motion, which the window's tests otherwise skip.
  MotionGlobalConfig.skipAnimations = false;
  const page = document.querySelector("[data-group-up] [data-side-page] > *");
  if (!(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  const widths: number[] = [];
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      widths.push(entry.contentRect.width);
    }
  });
  observer.observe(page);
  await expect.poll(() => widths).toHaveLength(1);
  const [alone] = widths;

  runWindowCommand("newTabInSplit");
  await landed(page, 2);
  expect(widths).toHaveLength(2);
  expect(widths[1]).toBeLessThan(alone ?? 0);

  // The keyboard is on the side that opened, which is the one that closes.
  runWindowCommand("closeSplit");
  await landed(page, 1);
  observer.disconnect();
  expect(widths).toEqual([alone, widths[1], alone]);
});

it("lays the side that stays out once as a side opens and the side panel steps out of its way", async () => {
  await renderAppWindow();
  // A chat, whose share of the row is by the room the panel leaves.
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  runWindowCommand("toggleSidePanel");
  await settled();
  MotionGlobalConfig.skipAnimations = false;
  const page = document.querySelector("[data-group-up] [data-side-page] > *");
  if (!(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  const widths: number[] = [];
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      widths.push(entry.contentRect.width);
    }
  });
  observer.observe(page);
  await expect.poll(() => widths).toHaveLength(1);
  expect(document.querySelector("aside[aria-label='Side Panel']")).not.toBe(
    null,
  );

  runWindowCommand("newTabInSplit");
  await landed(page, 2);
  // The split lands at once; the panel's slide away runs on after it.
  await expect
    .poll(() => document.querySelector("aside[aria-label='Side Panel']"))
    .toBe(null);
  await nextFrame();
  observer.disconnect();
  expect(widths).toHaveLength(2);
});

it("fills the row with the side that stays once the other has closed through a sidebar slide", async () => {
  await renderAppWindow();
  runWindowCommand("newTab");
  runWindowCommand("newTabInSplit");
  await settled();
  MotionGlobalConfig.skipAnimations = false;
  const page = document.querySelector("[data-group-up] [data-side-page] > *");
  const row = document.querySelector("[data-group-up] [data-group-sides]");
  if (!(page instanceof HTMLElement) || !(row instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  /** How far short of the row the page is as it is let go. */
  let shortOfRow: number | undefined;
  const observer = new MutationObserver(() => {
    if (page.style.width === "") {
      shortOfRow ??= row.offsetWidth - page.offsetWidth;
    }
  });

  // The slide takes the two sides through first, then one starts to close.
  onTestFinished(() => {
    observer.disconnect();
    MotionGlobalConfig.useManualTiming = false;
  });
  MotionGlobalConfig.useManualTiming = true;
  flushSync(() => {
    runWindowCommand("toggleSidebar");
  });
  expect(page.style.width).not.toBe("");
  observer.observe(page, { attributeFilter: ["style"], attributes: true });
  flushSync(() => {
    runWindowCommand("closeSplit");
  });
  MotionGlobalConfig.useManualTiming = false;
  await landed(page, 1);
  observer.disconnect();
  expect(shortOfRow).toBe(0);
});

it("opens a web page beside a chat at its width at once, with its card drawn from the first frame", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  const store = getDefaultStore();
  const chatTab = store
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.kind === "screen" && tab.href.includes("a-chat"));
  if (!chatTab) {
    throw new TypeError("no chat tab");
  }
  MotionGlobalConfig.skipAnimations = false;
  /** What the opening side showed while it moved: its widths, and whether it was ever an empty card. */
  const seen = {
    empty: false,
    widths: new Set<number>(),
  };
  // The opening side's place, which cuts what it shows until it lands.
  const moving = () =>
    document.querySelector(
      "[data-group-up] [data-group-sides] > [data-guest-clip]",
    );
  const watch = () => {
    const place = moving();
    if (!place) {
      return;
    }
    seen.widths.add(Math.round(place.getBoundingClientRect().width));
    seen.empty ||= place.querySelector("[data-side-empty]") !== null;
  };
  const mutations = new MutationObserver(watch);
  mutations.observe(document.body, {
    attributes: true,
    childList: true,
    subtree: true,
  });

  store.set(tabsChangeAtom, {
    args: [
      {
        ask: { chatTab: chatTab.id, gesture: "click" },
        id: StoreId.newTabId(),
        openedAt: Date.now(),
        url: "https://example.com/a",
      },
    ],
    op: "openPageBesideChat",
  });
  await expect
    .poll(() => document.querySelector('[data-group-up] [data-side-page="1"]'))
    .not.toBe(null);
  mutations.disconnect();
  const landedWidth = Math.round(
    document
      .querySelector("[data-group-up] [data-group-sides] > :last-child")
      ?.getBoundingClientRect().width ?? 0,
  );
  expect({ empty: seen.empty, widths: [...seen.widths] }).toEqual({
    empty: false,
    widths: [landedWidth],
  });
});

it("keeps the side panel drawn while the side with the keyboard opens beside it", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  runWindowCommand("toggleSidePanel");
  await settled();
  const store = getDefaultStore();
  const chatTab = store
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.kind === "screen" && tab.href.includes("a-chat"));
  const panel = () => document.querySelector("aside[aria-label='Side Panel']");
  if (!chatTab || !panel()?.hasChildNodes()) {
    throw new TypeError("no chat tab or panel");
  }
  MotionGlobalConfig.skipAnimations = false;
  const moving = () =>
    document.querySelector(
      "[data-group-up] [data-group-sides] > [data-guest-clip]",
    );
  /** Whether the side was seen moving, and the panel stood empty at any point while it did. */
  let sawMoving = false;
  let wasEmpty = false;
  const mutations = new MutationObserver(() => {
    const aside = panel();
    if (moving()) {
      sawMoving = true;
      if (aside && !aside.hasChildNodes()) {
        wasEmpty = true;
      }
    }
  });
  mutations.observe(document.body, {
    attributes: true,
    childList: true,
    subtree: true,
  });

  store.set(tabsChangeAtom, {
    args: [
      {
        ask: { chatTab: chatTab.id, gesture: "click" },
        id: StoreId.newTabId(),
        openedAt: Date.now(),
        url: "https://example.com/a",
      },
    ],
    op: "openPageBesideChat",
  });
  await expect
    .poll(() => document.querySelector('[data-group-up] [data-side-page="1"]'))
    .not.toBe(null);
  mutations.disconnect();
  expect({ sawMoving, wasEmpty }).toEqual({ sawMoving: true, wasEmpty: false });
});

it("keeps a chat beside a page at its width in the frame the window resizes", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  const store = getDefaultStore();
  const chatTab = store
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.kind === "screen" && tab.href.includes("a-chat"));
  if (!chatTab) {
    throw new TypeError("no chat tab");
  }
  store.set(tabsChangeAtom, {
    args: [
      {
        ask: { chatTab: chatTab.id, gesture: "click" },
        id: StoreId.newTabId(),
        openedAt: Date.now(),
        url: "https://example.com/a",
      },
    ],
    op: "openPageBesideChat",
  });
  await expect
    .poll(
      () =>
        document.querySelectorAll("[data-group-up] [data-group-side]").length,
    )
    .toBe(2);
  await settled();
  const row = document.querySelector("[data-group-up] [data-group-sides]");
  const scroller = row?.parentElement;
  const chat = row?.firstElementChild;
  if (!(scroller instanceof HTMLElement) || !(chat instanceof HTMLElement)) {
    throw new TypeError("no row");
  }
  scroller.style.flex = "none";
  scroller.style.width = "1400px";
  await settled();
  await nextFrame();
  const before = chat.getBoundingClientRect().width;

  // Read in the same task as the resize, before any render can follow it.
  scroller.style.width = "2000px";
  expect([before, chat.getBoundingClientRect().width]).toEqual([500, 500]);
});

it("keeps the narrower side a drag kept at its width as the window resizes", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  const store = getDefaultStore();
  const chatTab = store
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.kind === "screen" && tab.href.includes("a-chat"));
  if (!chatTab?.group) {
    throw new TypeError("no chat tab");
  }
  store.set(tabsChangeAtom, {
    args: [
      {
        ask: { chatTab: chatTab.id, gesture: "click" },
        id: StoreId.newTabId(),
        openedAt: Date.now(),
        url: "https://example.com/a",
      },
    ],
    op: "openPageBesideChat",
  });
  await expect
    .poll(
      () =>
        document.querySelectorAll("[data-group-up] [data-group-side]").length,
    )
    .toBe(2);
  store.set(tabsChangeAtom, {
    args: [chatTab.group, { share: 0.75, sideWidth: { at: 1, width: 400 } }],
    op: "withGroupOwn",
  });
  await settled();
  const row = document.querySelector("[data-group-up] [data-group-sides]");
  const scroller = row?.parentElement;
  const [chat, page] = [...(row?.children ?? [])];
  if (
    !(scroller instanceof HTMLElement) ||
    !(chat instanceof HTMLElement) ||
    !(page instanceof HTMLElement)
  ) {
    throw new TypeError("no row");
  }
  scroller.style.flex = "none";
  scroller.style.width = "1400px";
  await settled();
  await nextFrame();
  const before = page.getBoundingClientRect().width;
  const chatBefore = chat.getBoundingClientRect().width;

  // Read in the same task as the resize, before any render can follow it.
  scroller.style.width = "2000px";
  expect(page.getBoundingClientRect().width).toBe(before);
  expect(chat.getBoundingClientRect().width).toBe(chatBefore + 600);

  // Under twice its width it stops at half, the page's place carrying the gap.
  scroller.style.width = "700px";
  expect(
    page.getBoundingClientRect().width - chat.getBoundingClientRect().width,
  ).toBeCloseTo(WINDOW_CARD_GAP);
});
