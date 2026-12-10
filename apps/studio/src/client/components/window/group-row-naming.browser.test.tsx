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

it("names a group from its row clicked again once it is up, not from the click that puts it up", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const first = getDefaultStore().get(groupOnScreenAtom) ?? "";
  runWindowCommand("newChat");
  await settled();
  expect(getDefaultStore().get(groupOnScreenAtom)).not.toBe(first);

  await userEvent.click(rowOf(first));
  await settled();
  expect(getDefaultStore().get(groupOnScreenAtom)).toBe(first);
  expect(nameField().query()).toBeNull();

  await userEvent.click(rowOf(first));
  await expect.element(nameField()).toHaveFocus();
});
