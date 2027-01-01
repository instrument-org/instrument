// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it } from "vitest";

import { runWindowCommand } from "../use-window-commands";
import { currentDrag, pressToDrag } from "./session";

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

const rows = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[data-group-list] [data-group-row]",
  ),
];

const middleOf = (element: Element) => {
  const rect = element.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
};

/** Lifts an element and carries it to a point, once it is drawn there. */
async function carry(element: Element, to: { x: number; y: number }) {
  const from = middleOf(element);
  pointer(element, "pointerdown", from);
  pointer(window, "pointermove", { x: from.x, y: from.y + 12 });
  pointer(window, "pointermove", to);
  await expect
    .poll(() =>
      Math.abs(
        (document.querySelector("[data-held]")?.getBoundingClientRect().top ??
          -1000) - to.y,
      ),
    )
    .toBeLessThan(40);
}

const flying = () =>
  document.querySelector<HTMLElement>("[data-flying-home] > *");

/**
 * Presses Escape within the page, so what it sets flying is seen from the
 * start: a key sent through the browser can come back once it has landed.
 */
const pressEscape = () => {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    }),
  );
};

/** How the drag lands in the sidebar's list, if it does. */
const sidebarDrop = () => {
  const at = currentDrag()?.landing;
  return at?.kind === "sidebar" ? at.drop.kind : undefined;
};

/** Every place a flight was at, frame by frame. */
async function flight() {
  const seen: DOMRect[] = [];
  while (flying()) {
    const picture = document.querySelector("[data-flying-home] > :last-child");
    if (picture) {
      seen.push(picture.getBoundingClientRect());
    }
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
  }
  return seen;
}

/** Follows what flies until it has landed: where it was last, and whether its place was ever in sight before that. */
async function landing(place: () => Element | null | undefined) {
  let last: DOMRect | undefined;
  let wasInSight = false;
  while (flying()) {
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    const picture = flying();
    const element = place();
    if (picture && element instanceof HTMLElement) {
      last = picture.getBoundingClientRect();
      wasInSight ||=
        element.style.clipPath === "" && picture.getAnimations().length === 0;
    }
  }
  const at = place()?.getBoundingClientRect();
  return {
    isThere:
      last !== undefined &&
      at !== undefined &&
      Math.abs(last.left - at.left) <= 1 &&
      Math.abs(last.top - at.top) <= 1,
    wasInSight,
  };
}

it("flies a sidebar row into the room it is let go in, and back to its place on Escape", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  runWindowCommand("newChat");
  await settled();
  const order = () => rows().map((row) => row.dataset.groupRow);
  const [first, second, third] = order();
  const row = () =>
    rows().find((each) => each.dataset.groupRow === first) ?? null;
  const [top, , bottom] = rows();
  if (!top || !bottom) {
    throw new Error("Three rows are drawn");
  }
  const past = middleOf(bottom);

  await carry(top, { x: past.x, y: past.y + 10 });
  pressEscape();
  expect(flying()).not.toBeNull();
  expect(await landing(row)).toEqual({ isThere: true, wasInSight: false });
  expect(order()).toEqual([first, second, third]);
  pointer(window, "pointerup", past);

  await carry(row() ?? top, { x: past.x, y: past.y + 10 });
  pointer(window, "pointerup", { x: past.x, y: past.y + 10 });
  expect(flying()).not.toBeNull();
  expect(await landing(row)).toEqual({ isThere: true, wasInSight: false });
  expect(order()).toEqual([second, third, first]);
});

it("flies a tab let go where nothing takes it back to its place in the strip, and none that lands", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  runWindowCommand("newTab");
  await settled();
  const tabs = () => [
    ...document.querySelectorAll("[data-group-up] [data-tab-key]"),
  ];
  const [tab] = tabs();
  const page = document.querySelector("[data-group-up] [data-side-page]");
  if (!tab || !page) {
    throw new Error("Two tabs are drawn");
  }
  const middle = middleOf(page);
  await carry(tab, middle);
  expect(currentDrag()?.landing).toBeUndefined();
  pointer(window, "pointerup", middle);
  expect(flying()).not.toBeNull();
  expect(await landing(() => tabs()[0])).toEqual({
    isThere: true,
    wasInSight: false,
  });

  const row = rows().find((each) => each.dataset.up === undefined);
  const [again] = tabs();
  if (!row || !again) {
    throw new Error("Another group is listed");
  }
  await carry(again, middleOf(row));
  // Between two rows until it has rested on this one.
  await expect.poll(sidebarDrop).toBe("into");
  pointer(window, "pointerup", middleOf(row));
  expect(flying()).toBeNull();
});

it("flies a tab let go between sidebar rows into the row of the group it makes there", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  runWindowCommand("newTab");
  await settled();
  const before = rows().map((row) => row.dataset.groupRow);
  const tab = document.querySelector("[data-group-up] [data-tab-key]");
  const [top, next] = rows();
  if (!tab || !top || !next) {
    throw new Error("Two tabs and two rows are drawn");
  }
  const between = {
    x: middleOf(top).x,
    y:
      (top.getBoundingClientRect().bottom + next.getBoundingClientRect().top) /
      2,
  };
  await carry(tab, between);
  await expect.poll(sidebarDrop).toBe("between");
  pointer(window, "pointerup", between);
  expect(flying()).not.toBeNull();
  const last = (await flight()).at(-1);
  const made = rows().find((row) => !before.includes(row.dataset.groupRow));
  const at = made?.getBoundingClientRect();
  expect(at && last && Math.abs(last.left - at.left)).toBeLessThanOrEqual(1);
  expect(
    at &&
      last &&
      Math.abs(last.top + last.height / 2 - (at.top + at.height / 2)),
  ).toBeLessThanOrEqual(1);
});

it("grows a tab let go at a lone page's edge from the pointer into the side it makes", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  runWindowCommand("newTab");
  await settled();
  const tab = document.querySelector("[data-group-up] [data-tab-key]");
  const page = document.querySelector("[data-group-up] [data-side-page]");
  if (!tab || !page) {
    throw new Error("Two tabs are drawn");
  }
  const rect = page.getBoundingClientRect();
  const edge = { x: rect.right - 10, y: rect.top + rect.height / 2 };
  await carry(tab, edge);
  await expect
    .poll(() => document.querySelector("[data-side-slot]"))
    .not.toBeNull();
  pointer(window, "pointerup", edge);
  const seen = await flight();
  const side = document
    .querySelector('[data-group-up] [data-group-side="1"]')
    ?.getBoundingClientRect();
  const [first] = seen;
  const last = seen.at(-1);
  if (!side || !first || !last) {
    throw new Error("A second side is drawn, and something grew into it");
  }
  expect(first.width).toBeLessThan(side.width / 2);
  expect(Math.abs(last.width - side.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(last.left - side.left)).toBeLessThanOrEqual(1);
});

it("flies a link held back to what was pressed for it on Escape", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const page = document.querySelector("[data-group-up] [data-side-page]");
  if (!page) {
    throw new Error("A page is drawn");
  }
  const mark = document.createElement("button");
  mark.style.cssText =
    "position:fixed;left:300px;top:60px;width:80px;height:24px";
  mark.addEventListener("pointerdown", (event) => {
    pressToDrag(event, () => ({
      grab: { x: 0, y: 0 },
      held: {
        id: "l",
        kind: "link",
        shortcut: true,
        title: "Apps",
        url: "instrument://screen/apps",
      },
    }));
  });
  document.body.append(mark);
  await carry(mark, middleOf(page));
  pressEscape();
  expect(flying()).not.toBeNull();
  const last = (await flight()).at(-1);
  const at = mark.getBoundingClientRect();
  mark.remove();
  expect(last && Math.abs(last.left - at.left)).toBeLessThanOrEqual(1);
  expect(
    last && Math.abs(last.top + last.height / 2 - (at.top + at.height / 2)),
  ).toBeLessThanOrEqual(1);
});
