// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { MotionGlobalConfig } from "motion/react";
import { afterEach, expect, it } from "vitest";

import { runWindowCommand } from "./use-window-commands";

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
  observer.disconnect();
  expect([
    document.querySelector("aside[aria-label='Side Panel']"),
    widths.length,
  ]).toEqual([null, 2]);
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
  runWindowCommand("toggleSidebar");
  await nextFrame();
  expect(page.style.width).not.toBe("");
  observer.observe(page, { attributeFilter: ["style"], attributes: true });
  runWindowCommand("closeSplit");
  await landed(page, 1);
  observer.disconnect();
  expect(shortOfRow).toBe(0);
});
