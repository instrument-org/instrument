// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";

import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom } from "./window-tabs";

/** Whether the row of the group up shows whole in the sidebar's list. */
function isUpRowInView() {
  const up = getDefaultStore().get(groupOnScreenAtom) ?? "";
  const row = document.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(up)}"]`,
  );
  const list = row?.closest<HTMLElement>("[data-group-list]");
  if (!row || !list) {
    return false;
  }
  const at = row.getBoundingClientRect();
  const shown = list.getBoundingClientRect();
  return at.top >= shown.top && at.bottom <= shown.bottom;
}

it("scrolls the sidebar to the row of a group that comes up out of view", async () => {
  await renderAppWindow();
  // More groups than the list shows at once, each with a screen of its own.
  for (let index = 0; index < 16; index++) {
    runWindowCommand("newChat");
    await settled();
    window.__studioDrive?.goto("/release-notes");
    await settled();
  }
  const list = document.querySelector<HTMLElement>("[data-group-list]");
  expect(list && list.scrollHeight > list.clientHeight).toBe(true);
  // The list scrolled to its end, away from the group up at its top.
  list?.scrollTo({ top: list.scrollHeight });
  await expect.poll(isUpRowInView).toBe(false);
  runWindowCommand("nextChat");
  await expect.poll(isUpRowInView).toBe(true);
});
