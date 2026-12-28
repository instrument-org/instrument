// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { runWindowCommand } from "../use-window-commands";
import { currentDrag } from "./session";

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
  await userEvent.keyboard("{Escape}");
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
  await expect.poll(() => currentDrag()?.landing?.kind).toBe("sidebar");
  pointer(window, "pointerup", middleOf(row));
  expect(flying()).toBeNull();
});
