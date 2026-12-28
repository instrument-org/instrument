// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";

/** The width the sidebar is at now. */
function sidebarWidth() {
  const handle = document.querySelector(
    '[role="separator"][aria-label="Resize the sidebar"]',
  );
  return Number(handle?.getAttribute("aria-valuenow"));
}

/** The room the sidebar takes and the width its handle reports, at each of the next frames. */
function widthsOverFrames(frames: number) {
  const handle = document.querySelector(
    '[role="separator"][aria-label="Resize the sidebar"]',
  );
  const list = document.querySelector<HTMLElement>("[data-group-list]");
  return new Promise<{ drawn: number; reported: number }[]>((resolve) => {
    const widths: { drawn: number; reported: number }[] = [];
    const read = () => {
      widths.push({
        drawn: Math.round(list?.getBoundingClientRect().right ?? 0),
        reported: Number(handle?.getAttribute("aria-valuenow")),
      });
      if (widths.length < frames) {
        requestAnimationFrame(read);
      } else {
        resolve(widths);
      }
    };
    requestAnimationFrame(read);
  });
}

it("holds the sidebar at one width in a window too narrow for its stored width", async () => {
  await page.viewport(1280, 800);
  await renderAppWindow();
  await settled();
  const [wide] = await widthsOverFrames(1);
  try {
    // Too narrow for the group to keep its least beside the sidebar as stored.
    await page.viewport(800, 800);
    await settled();
    // Past the frames the narrowed sidebar takes to redraw.
    await widthsOverFrames(4);
    const widths = await widthsOverFrames(8);
    const [first] = widths;
    expect(first?.reported).toBeLessThan(wide?.reported ?? 0);
    expect(widths).toEqual(
      widths.map(() => ({ drawn: first?.reported, reported: first?.reported })),
    );
  } finally {
    await page.viewport(1280, 800);
  }
});

it("gives a split the room its sides need, in one step, and takes it back as the split closes", async () => {
  await page.viewport(900, 800);
  try {
    await renderAppWindow();
    runWindowCommand("newTab");
    await settled();
    await widthsOverFrames(4);
    const alone = sidebarWidth();
    const list = document.querySelector<HTMLElement>("[data-group-list]");
    const sidePage = document.querySelector<HTMLElement>(
      "[data-group-up] [data-side-page] > *",
    );
    if (!list || !sidePage) {
      throw new TypeError("no list or page");
    }
    const drawn: number[] = [];
    const pageWidths: number[] = [];
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        if (target === list) {
          drawn.push(list.offsetWidth);
        } else {
          pageWidths.push(sidePage.offsetWidth);
        }
      }
    });
    observer.observe(list);
    observer.observe(sidePage);
    await expect.poll(() => [drawn.length, pageWidths.length]).toEqual([1, 1]);

    runWindowCommand("newTabInSplit");
    await settled();
    await widthsOverFrames(8);
    const split = sidebarWidth();
    expect(split).toBeLessThan(alone);
    const row = document.querySelector("[data-group-up] [data-group-sides]");
    const view = row?.parentElement;
    expect(view?.scrollWidth).toBe(view?.clientWidth);
    expect(drawn).toHaveLength(2);
    expect(pageWidths).toHaveLength(2);

    runWindowCommand("closeSplit");
    await settled();
    await widthsOverFrames(8);
    observer.disconnect();
    expect(sidebarWidth()).toBe(alone);
    expect(drawn).toHaveLength(3);
    expect(pageWidths).toHaveLength(3);
  } finally {
    await page.viewport(1280, 800);
  }
});
