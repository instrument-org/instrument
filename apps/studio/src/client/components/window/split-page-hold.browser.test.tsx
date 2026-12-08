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
