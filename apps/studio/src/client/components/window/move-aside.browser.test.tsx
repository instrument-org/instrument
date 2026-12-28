// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { currentDrag } from "./drag/session";
import { runWindowCommand } from "./use-window-commands";

const pointer = (
  target: EventTarget,
  type: string,
  { x, y }: { x: number; y: number },
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: x,
      clientY: y,
      isPrimary: true,
    }),
  );

const cards = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[data-group-up] [data-group-side]",
  ),
];

const boxOf = (element: Element | null | undefined) => {
  const rect = element?.getBoundingClientRect();
  return rect && [rect.left, rect.top, rect.width, rect.height].map(Math.round);
};

const slot = () => boxOf(document.querySelector("[data-side-slot]"));

const atRest = () =>
  Promise.all(
    document.getAnimations().map((each) => each.finished.catch(() => {})),
  );

/** Lifts the last tab of the group up. */
function liftTab() {
  const tab = [
    ...document.querySelectorAll("[data-group-up] [data-tab-key]"),
  ].at(-1);
  if (!tab) {
    throw new Error("No tab to hold");
  }
  const rect = tab.getBoundingClientRect();
  const at = { x: rect.x + 20, y: rect.y + rect.height / 2 };
  pointer(tab, "pointerdown", at);
  pointer(window, "pointermove", { x: at.x, y: at.y + 20 });
}

it.each([
  { panel: "closed", side: 1 },
  { panel: "closed", side: 0 },
  // It steps out for the split, so the sides stand in the room it leaves.
  { panel: "open", side: 1 },
] as const)(
  "stands a lone side aside at once for a tab at its edge, where letting go leaves both (side $side, side panel $panel)",
  async ({ panel, side }) => {
    await page.viewport(1240, 840);
    await renderAppWindow();
    // A new chat starts with the panel open.
    runWindowCommand("newChat");
    await settled();
    runWindowCommand("newTab");
    await settled();
    const isPanelOpen = () =>
      document.querySelector("aside[aria-label='Side Panel']") !== null;
    if (isPanelOpen() !== (panel === "open")) {
      runWindowCommand("toggleSidePanel");
      await settled();
    }
    await atRest();
    const [card] = cards();
    const alone = card?.getBoundingClientRect();
    const boxAlone = boxOf(card);
    const held = card?.dataset.tabUp;
    if (!alone) {
      throw new Error("No side is drawn");
    }
    const middle = { x: alone.x + alone.width / 2, y: alone.y + 300 };
    const edge = {
      x: side === 0 ? alone.left + 30 : alone.right - 30,
      y: middle.y,
    };

    liftTab();
    pointer(window, "pointermove", edge);
    await expect.poll(slot).toBeDefined();
    await atRest();
    await expect.poll(isPanelOpen).toBe(false);
    // As tall as the card, its tab bar included.
    expect([slot()?.[1], slot()?.[3]]).toEqual([
      Math.round(alone.top),
      Math.round(alone.height),
    ]);
    // The side shows the tab it is left with.
    expect(cards()[0]?.dataset.tabUp).not.toBe(held);

    // Back over the page it stands as it was.
    await userEvent.keyboard("{Escape}");
    await expect.poll(slot).toBeUndefined();
    await expect.poll(() => boxOf(cards()[0])).toEqual(boxAlone);
    expect(cards()[0]?.dataset.tabUp).toBe(held);
    pointer(window, "pointerup", middle);

    liftTab();
    pointer(window, "pointermove", edge);
    await expect.poll(slot).toBeDefined();
    const opened = slot();
    const beside = boxOf(cards()[0]);
    // The card, its page and the place left change on one frame: nothing is
    // still on its way.
    expect(
      boxOf(document.querySelector("[data-group-up] [data-side-page]"))?.[2],
    ).toBe(beside?.[2]);
    await atRest();
    expect([slot(), boxOf(cards()[0])]).toEqual([opened, beside]);
    // The whole of the place left takes it, up to the top of the row.
    const inSlot = {
      x: (opened?.[0] ?? 0) + (opened?.[2] ?? 0) / 2,
      y: alone.top + 10,
    };
    pointer(window, "pointermove", inSlot);
    await expect
      .poll(() => currentDrag()?.landing)
      .toMatchObject({ kind: "side", side, split: true });
    pointer(window, "pointerup", inSlot);
    await settled();
    expect(cards()).toHaveLength(2);
    expect(slot()).toBeUndefined();
    expect(cards().map(boxOf)).toEqual(
      side === 0 ? [opened, beside] : [beside, opened],
    );
    expect(cards()[side]?.dataset.tabUp).toBe(held);
  },
);
