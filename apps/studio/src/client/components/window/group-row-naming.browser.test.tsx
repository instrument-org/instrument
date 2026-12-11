// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom } from "./window-tabs";

function rowOf(group: string) {
  const row = document.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(group)}"]`,
  );
  if (!row) {
    throw new Error(`No sidebar row for ${group}`);
  }
  return row;
}

const nameField = () => page.getByRole("textbox", { name: "Tab group name" });

it("names a group from a double-click on its row once it is up, and closes the field on a click to another group", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const first = getDefaultStore().get(groupOnScreenAtom) ?? "";
  runWindowCommand("newChat");
  await settled();
  const second = getDefaultStore().get(groupOnScreenAtom) ?? "";
  expect(second).not.toBe(first);

  // A double-click on a row not yet up only puts it up.
  await userEvent.dblClick(rowOf(first));
  await settled();
  expect(getDefaultStore().get(groupOnScreenAtom)).toBe(first);
  expect(nameField().query()).toBeNull();

  // A single click on the row up does nothing more.
  await userEvent.click(rowOf(first));
  await settled();
  expect(nameField().query()).toBeNull();

  await userEvent.dblClick(rowOf(first));
  await expect.element(nameField()).toHaveFocus();

  await userEvent.click(rowOf(second));
  await settled();
  expect(getDefaultStore().get(groupOnScreenAtom)).toBe(second);
  expect(nameField().query()).toBeNull();
});
