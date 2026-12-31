// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { getDefaultStore } from "jotai";

import { chatListOptions } from "./chat-list-query";
import { unfinishedRunsOptions } from "./unfinished-runs-query";
import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/** The side panel with no chat scheduled. */
async function panelWithNothingScheduled() {
  await panelOver([]);
}

async function panelOver(chats: unknown[]) {
  await renderAppWindow();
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

const scheduledChat = (unread: boolean, status = "idle") =>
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
    status,
    unread,
  });

/** The addresses of the group up. */
const hrefsUp = () => {
  const up = getDefaultStore().get(groupOnScreenAtom);
  return getDefaultStore()
    .get(windowTabsAtom)
    .tabs.filter((tab) => tab.group === up)
    .map((tab) => (tab.kind === "screen" ? tab.href : tab.kind));
};

const named = (title: string) =>
  [
    ...(document.querySelector("[data-side-panel]")?.querySelectorAll("*") ??
      []),
  ].filter((each) => each.children.length === 0 && each.textContent === title);

it("works out no run times again as other chats come or a scheduled one is read", async () => {
  await panelOver([scheduledChat(true)]);
  // Read once each time a rule's runs are worked out.
  const { Temporal } = globalThis as unknown as {
    Temporal: { Instant: { fromEpochMilliseconds: (ms: number) => unknown } };
  };
  const workedOut = vi.spyOn(Temporal.Instant, "fromEpochMilliseconds");
  const others = ["Bread for Saturday", "Oven repair", "Market stall"];
  for (const count of [1, 2, 3]) {
    sharedQueryClient.setQueryData(chatListOptions().queryKey, [
      scheduledChat(count < 3),
      ...others
        .slice(0, count)
        .map((title, at) => chat(`cht_other${at}`, title)),
    ] as never);
    await expect.poll(() => named(others[count - 1] ?? "").length).toBe(1);
  }
  await settled();
  expect(workedOut).not.toHaveBeenCalled();
  workedOut.mockRestore();
});

it("lists a scheduled chat once, with its unread dot", async () => {
  await panelOver([
    scheduledChat(true),
    chat("cht_other", "Bread for Saturday"),
  ]);
  await expect.poll(() => named("Bread for Saturday").length).toBe(1);
  expect(named("Flour prices")).toHaveLength(1);
  expect(
    named("Flour prices")[0]
      ?.closest("button")
      ?.querySelector('[data-icon-dot="unread"]'),
  ).toBeTruthy();
});

it("grays the panel at rest, all but its chats' dots", async () => {
  await panelOver([
    {
      archived: false,
      holds: { apps: [], files: [], sites: [] },
      id: "cht_asking",
      lastUserMessageAt: Date.now(),
      status: "waiting",
      title: "Cookie box labels",
      unread: true,
      updatedAt: new Date(),
    },
  ]);
  const panel = document.querySelector("[data-side-panel]");
  const filtersOver = (part: Element | null | undefined) => {
    const filters: string[] = [];
    for (let at = part; at && at !== document.body; at = at.parentElement) {
      const { filter } = getComputedStyle(at);
      if (filter !== "none") {
        filters.push(filter);
      }
    }
    return filters;
  };
  await expect
    .poll(() => panel?.querySelector('[data-icon-dot="asking"]') !== null)
    .toBe(true);
  const dot = panel?.querySelector('[data-icon-dot="asking"]');
  expect(filtersOver(dot)).toEqual([]);
  // The dot's own icon, and a row with no dot anywhere in it.
  expect(filtersOver(dot?.parentElement?.querySelector("svg"))).toEqual([
    "grayscale(1)",
  ]);
  const files = [...(panel?.querySelectorAll("button") ?? [])].find(
    (each) => each.textContent === "Browse files",
  );
  expect(filtersOver(files)).toEqual(["grayscale(1)"]);
});

it("says a scheduled chat whose last turn stopped short didn't finish, in place of its next run", async () => {
  await panelOver([scheduledChat(false, "limited")]);
  await expect
    .element(page.getByRole("button", { name: /^Flour prices/ }))
    .toMatchTextContent("Didn’t finish");
});

it("opens the Scheduled chats page from See all, with one chat scheduled", async () => {
  await panelOver([scheduledChat(false)]);
  await page.getByRole("button", { name: "See all scheduled chats" }).click();
  await expect.poll(hrefsUp).toEqual(["/scheduled"]);
});

it("counts the chats whose run waits on the person, and none once they are asked for", async () => {
  await panelOver([scheduledChat(false)]);
  const unfinished = (progress?: string) => {
    sharedQueryClient.setQueryData(unfinishedRunsOptions().queryKey, [
      {
        chatId: "cht_scheduled",
        first: 1,
        last: 1,
        reason: "appClosed",
        ...(progress && { progress }),
      },
    ] as never);
  };
  const row = page.getByRole("button", { name: "1 didn’t finish" });
  await expect.element(row).not.toBeInTheDocument();
  unfinished();
  await expect.element(row).toBeVisible();
  unfinished("running");
  await expect.element(row).not.toBeInTheDocument();
  unfinished();
  await row.click();
  await expect.poll(hrefsUp).toEqual(["/scheduled"]);
});
