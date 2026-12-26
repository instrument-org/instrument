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

/** The side panel with no chat scheduled, scheduled chats on or off. */
async function panelWithNothingScheduled(isOn: boolean) {
  await panelOver([], isOn);
}

async function panelOver(chats: unknown[], isOn = true) {
  await renderAppWindow();
  getDefaultStore().set(featuresAtom, (features) => ({
    ...features,
    scheduled_chats: isOn,
  }));
  sharedQueryClient.setQueryData(chatListOptions().queryKey, chats as never);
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

it("lists a scheduled chat once, with its unread dot", async () => {
  const chat = (id: string, title: string, rest = {}) => ({
    archived: false,
    holds: { apps: [], files: [], sites: [] },
    id,
    lastUserMessageAt: Date.now(),
    status: "idle",
    title,
    unread: false,
    updatedAt: new Date(),
    ...rest,
  });
  await panelOver([
    chat("cht_scheduled", "Flour prices", {
      schedule: {
        name: "Every day at 8 AM",
        paused: false,
        rule: {
          recurrenceRules: [{ frequency: "daily" }],
          start: "2026-01-01T08:00:00",
          timeZone: "UTC",
        },
        runsOn: "device",
      },
      unread: true,
    }),
    chat("cht_other", "Bread for Saturday"),
  ]);
  const panel = document.querySelector("[data-side-panel]");
  const named = (title: string) =>
    [...(panel?.querySelectorAll("*") ?? [])].filter(
      (each) => each.children.length === 0 && each.textContent === title,
    );
  await expect.poll(() => named("Bread for Saturday").length).toBe(1);
  expect(named("Flour prices")).toHaveLength(1);
  expect(
    named("Flour prices")[0]
      ?.closest("button")
      ?.querySelector('[data-chat-mark="unread"]'),
  ).toBeTruthy();
});
