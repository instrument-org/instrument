// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { chatListOptions } from "./chat-list-query";
import { runWindowCommand } from "./use-window-commands";

/** The side panel with no chat scheduled. */
async function panelWithNothingScheduled() {
  await renderAppWindow();
  sharedQueryClient.setQueryData(chatListOptions().queryKey, []);
  // Two sides leave no room beside them, so the panel floats over them.
  runWindowCommand("newTabInSplit");
  await settled();
  runWindowCommand("toggleSidePanel");
  await settled();
}

const scheduleRow = () =>
  page.getByRole("button", { exact: true, name: "Schedule a chat" });

it("offers Schedule a chat while nothing is scheduled, opening a chat with a schedule's start in its box", async () => {
  await panelWithNothingScheduled();
  await scheduleRow().click();
  await expect
    .poll(() =>
      [...document.querySelectorAll('[contenteditable="true"]')].some((box) =>
        box.textContent.startsWith("Every weekday at 8 AM,"),
      ),
    )
    .toBe(true);
});
