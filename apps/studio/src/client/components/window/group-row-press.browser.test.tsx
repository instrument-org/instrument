// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { letGo, moveBy, pressOn } from "@/tests/pointer-drag";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom } from "./window-tabs";

function rowOf(group: string) {
  const row = document.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(group)}"]`,
  );
  if (!row) {
    throw new Error(`No sidebar row for ${group}`);
  }
  return page.elementLocator(row);
}

const groupUp = () => getDefaultStore().get(groupOnScreenAtom);

/** The groups in the sidebar's order, top first. */
const rowOrder = () =>
  [...document.querySelectorAll<HTMLElement>("[data-group-row]")].map(
    (row) => row.dataset.groupRow,
  );

async function twoGroups() {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const first = groupUp() ?? "";
  runWindowCommand("newChat");
  await settled();
  const second = groupUp() ?? "";
  expect(second).not.toBe(first);
  return { first, second };
}

it("puts a group up as its row is pressed, before the button is let go", async () => {
  const { first } = await twoGroups();

  await pressOn(rowOf(first));
  await settled();
  expect(groupUp()).toBe(first);

  await letGo();
  await settled();
  expect(groupUp()).toBe(first);
});

it("keeps a group put up by a press up as the press goes on to drag its row elsewhere in the list", async () => {
  const { first, second } = await twoGroups();
  const before = rowOrder();
  const firstAt = before.indexOf(first);
  const secondAt = before.indexOf(second);

  const from = rowOf(first).element().getBoundingClientRect();
  const past = rowOf(second).element().getBoundingClientRect();
  // Drag the row not up past the other one. A group lands at the slot
  // nearest the pointer, and the row's own slot stays open while it is held,
  // so let go well short of halfway back to it: a few px of layout shift
  // must not tip the drop back into place.
  await pressOn(rowOf(first));
  await moveBy(0, 8);
  await settled();
  expect(groupUp()).toBe(first);
  const to =
    past.top +
    past.height / 2 +
    (secondAt > firstAt ? 1 : -1) * past.height * 0.4;
  await moveBy(0, to - (from.top + from.height / 2 + 8));
  await settled();
  await letGo();
  await settled();

  expect(groupUp()).toBe(first);
  const after = rowOrder();
  expect(after.indexOf(first) > after.indexOf(second)).toBe(secondAt > firstAt);
});
