// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { featuresAtom } from "@/client/atoms/features";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { chatListOptions } from "./chat-list-query";
import { runWindowCommand } from "./use-window-commands";

const FEATURES = {
  context_ring: false,
  guides: false,
  other_computers: false,
  workspace_process: false,
};

/** The side panel with no chat scheduled, scheduled chats on or off. */
async function panelWithNothingScheduled(isOn: boolean) {
  await renderAppWindow();
  getDefaultStore().set(featuresAtom, { ...FEATURES, scheduled_chats: isOn });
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
  await panelWithNothingScheduled(true);
  await scheduleRow().click();
  await expect
    .poll(() =>
      [...document.querySelectorAll('[contenteditable="true"]')].some((box) =>
        box.textContent.startsWith("Every weekday at 8 AM,"),
      ),
    )
    .toBe(true);
});

it("leaves the Scheduled section out while scheduled chats are off", async () => {
  await panelWithNothingScheduled(false);
  expect(document.querySelector("[data-side-panel]")).toBeTruthy();
  expect(scheduleRow().query()).toBeNull();
});
