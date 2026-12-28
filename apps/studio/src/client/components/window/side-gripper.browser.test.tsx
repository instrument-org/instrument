// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { currentDrag } from "./drag/session";
import { runWindowCommand } from "./use-window-commands";
import {
  groupOnScreenAtom,
  tabsChangeAtom,
  windowTabsAtom,
} from "./window-tabs";

const up = () => getDefaultStore().get(groupOnScreenAtom) ?? "";

/** A group's sides as the ids of their tabs, and the one up on each. */
const sidesOf = (group: string) =>
  groupLayoutOf(getDefaultStore().get(windowTabsAtom), group).sides.map(
    (side) => ({ tabs: side.tabs.map((tab) => tab.id), up: side.up }),
  );

const middleOf = (selector: string, nth = 0) => {
  const rect = document
    .querySelectorAll(selector)
    [nth]?.getBoundingClientRect();
  if (!rect) {
    throw new Error(`Nothing at ${selector}`);
  }
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
};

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

/** Presses a side's gripper and lets it go at a point, once it would land as `landing` there. */
async function dragSide(
  side: 0 | 1,
  to: { x: number; y: number },
  landing: object,
) {
  await holdSide(side, to, landing);
  pointer(window, "pointerup", to);
  await settled();
}

async function holdSide(
  side: 0 | 1,
  to: { x: number; y: number },
  landing: object,
) {
  const at = middleOf("[data-group-up] [data-side-gripper]", side);
  const gripper = document.elementFromPoint(at.x, at.y);
  if (!gripper?.closest("[data-side-gripper]")) {
    throw new Error("The gripper is covered");
  }
  pointer(gripper, "pointerdown", at);
  pointer(window, "pointermove", { x: at.x, y: at.y + 20 });
  pointer(window, "pointermove", to);
  await expect.poll(() => currentDrag()?.landing).toMatchObject(landing);
}

/** Where the side showing a tab stands, once nothing glides. */
const standsAt = async (tab: string | undefined) => {
  await Promise.all(
    document.getAnimations().map((each) => each.finished.catch(() => {})),
  );
  const rect = document
    .querySelector(`[data-group-up] [data-tab-up="${tab ?? ""}"]`)
    ?.getBoundingClientRect();
  return [Math.round(rect?.left ?? NaN), Math.round(rect?.width ?? NaN)];
};

it("carries all of a side's tabs by its gripper, to the other side and into a group in the sidebar", async () => {
  await renderAppWindow();
  const other = up();
  const [was] = sidesOf(other);
  runWindowCommand("newChat");
  await settled();
  const split = up();
  runWindowCommand("newTabInSplit");
  await settled();
  runWindowCommand("newTab");
  await settled();
  runWindowCommand("newTab");
  await settled();
  // The middle one of the right side's three up, so neither end is up by chance.
  runWindowCommand("previousTab");
  await settled();
  const [left, right] = sidesOf(split);
  expect(right?.tabs).toHaveLength(3);
  expect(right?.up).toBe(right?.tabs[1]);

  await dragSide(1, middleOf("[data-group-up] [data-group-side]", 0), {
    kind: "swap",
    side: 0,
  });
  expect(sidesOf(split)).toEqual([right, left]);

  await dragSide(0, middleOf(`[data-group-row="${CSS.escape(other)}"]`), {
    drop: { group: other, kind: "into" },
  });
  expect(sidesOf(split)).toEqual([left]);
  expect(sidesOf(other)).toEqual([
    { tabs: [...(was?.tabs ?? []), ...(right?.tabs ?? [])], up: right?.up },
  ]);
  expect(up()).toBe(other);
});

it("moves the other side into the held side's place while it is held over it, where letting go leaves them", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const split = up();
  runWindowCommand("newTabInSplit");
  await settled();
  getDefaultStore().set(tabsChangeAtom, {
    args: [split, { share: 0.4 }],
    op: "withGroupOwn",
  });
  await settled();
  const [left, right] = sidesOf(split);
  const leftAtRest = await standsAt(left?.up);
  const rightAtRest = await standsAt(right?.up);
  expect(leftAtRest[1]).not.toBe(rightAtRest[1]);
  const overLeft = middleOf("[data-group-up] [data-group-side]", 0);
  const overRight = middleOf("[data-group-up] [data-group-side]", 1);
  const slot = () => {
    const rect = document
      .querySelector("[data-side-slot]")
      ?.getBoundingClientRect();
    return rect && [Math.round(rect.left), Math.round(rect.width)];
  };

  await holdSide(1, overLeft, { kind: "swap", side: 0 });
  // The place left for the side held is where the other one was.
  await expect.poll(slot).toEqual([leftAtRest[0], rightAtRest[1]]);
  const leftSwapped = await standsAt(left?.up);
  expect(leftSwapped[0]).toBeGreaterThan(leftAtRest[0] ?? NaN);

  // Over its own place, the other goes back to where it was.
  pointer(window, "pointermove", overRight);
  await expect.poll(slot).toEqual(rightAtRest);
  expect(await standsAt(left?.up)).toEqual(leftAtRest);

  pointer(window, "pointermove", overLeft);
  await expect.poll(slot).toEqual([leftAtRest[0], rightAtRest[1]]);
  pointer(window, "pointerup", overLeft);
  await settled();
  expect(sidesOf(split)).toEqual([right, left]);
  expect(slot()).toBeUndefined();
  expect(await standsAt(left?.up)).toEqual(leftSwapped);
  expect(await standsAt(right?.up)).toEqual([leftAtRest[0], rightAtRest[1]]);
});

it("opens a menu at a click or a right-click on the gripper, which swaps the sides or moves the side to a new group", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const split = up();
  runWindowCommand("newTabInSplit");
  await settled();
  runWindowCommand("newTab");
  await settled();
  const [left, right] = sidesOf(split);
  const pick = async (
    nth: 0 | 1,
    name: string,
    button: "left" | "right" = "left",
  ) => {
    await userEvent.click(
      page.getByRole("button", { name: "Move side" }).nth(nth),
      { button },
    );
    await userEvent.click(page.getByRole("menuitem", { name }));
    await settled();
  };

  await pick(1, "Swap Sides");
  expect(sidesOf(split)).toEqual([right, left]);

  await pick(0, "Move to New Tab Group", "right");
  expect(sidesOf(split)).toEqual([left]);
  expect(up()).not.toBe(split);
  expect(sidesOf(up())).toEqual([right]);
});

it.each(["left", "right"] as const)(
  "closes its menu on a second %s click",
  async (button) => {
    await renderAppWindow();
    runWindowCommand("newTabInSplit");
    await settled();
    const click = () =>
      userEvent.click(page.getByRole("button", { name: "Move side" }).nth(1), {
        button,
      });
    const item = page.getByRole("menuitem", { name: "Swap Sides" });

    await click();
    await expect.element(item).toBeVisible();
    await click();
    await settled();
    await expect.element(item).not.toBeInTheDocument();
    await click();
    await expect.element(item).toBeVisible();
  },
);
