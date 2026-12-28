import { renderInBrowser } from "@/tests/render-browser";
import {
  DeviceIdSchema,
  type Schedule,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { ChatMark } from "./chat-mark";
import { type Chat } from "./chats";

const DAILY: Schedule = {
  name: "Every day at 8 AM",
  paused: false,
  rule: {
    recurrenceRules: [{ frequency: "daily" }],
    start: "2026-01-01T08:00:00",
    timeZone: "UTC",
  },
  runsOn: DeviceIdSchema.parse("dev_7Q2M4K9X"),
};

/** Ran once, on a day gone by. */
const RAN: Schedule = {
  ...DAILY,
  rule: { start: "2026-01-01T08:00:00", timeZone: "UTC" },
};

/** What the mark shows: its type icon or the spinner, then its badge and its dot. */
async function shownBy(chat: Partial<Chat>) {
  const { container } = await renderInBrowser(
    <ChatMark
      chat={{ status: "idle", unread: false, working: false, ...chat }}
    />,
  );
  const read = (name: string) =>
    container
      .querySelector(`[data-chat-${name}]`)
      ?.getAttribute(`data-chat-${name}`);
  return [
    read("type"),
    read("working") === undefined ? undefined : "spinner",
    read("badge"),
    read("mark"),
  ].filter((each) => each !== undefined && each !== null);
}

describe("a chat's mark", () => {
  it.each<[string, Partial<Chat>, string[]]>([
    ["a plain chat", {}, ["chat"]],
    ["a branch", { branched: true }, ["branch"]],
    ["a scheduled branch", { branched: true, schedule: DAILY }, ["scheduled"]],
    ["a paused schedule", { schedule: { ...DAILY, paused: true } }, ["paused"]],
    ["a schedule with no run left", { schedule: RAN }, ["chat"]],
    [
      "a scheduled chat that failed, unread",
      { schedule: DAILY, status: "failed", unread: true },
      ["scheduled", "stopped", "unread"],
    ],
    [
      "a branch at its limit",
      { branched: true, status: "limited" },
      ["branch", "stopped"],
    ],
    [
      "a scheduled chat asking while a task of it works",
      { schedule: DAILY, status: "waiting", working: true },
      ["scheduled", "asking"],
    ],
    [
      "a scheduled chat at work, unread",
      { schedule: DAILY, status: "working", unread: true, working: true },
      ["spinner", "unread"],
    ],
    ["a chat the person stopped", { status: "stopped" }, ["chat"]],
  ])("of %s", async (_label, chat, shown) => {
    expect(await shownBy(chat)).toEqual(shown);
  });

  it.each([14, 16] as const)(
    "keeps its badge clear of its dot at %spx, in a row that sizes its icons",
    async (size) => {
      const { container } = await renderInBrowser(
        <div className="[&_svg:not([class*='size-'])]:size-4">
          <ChatMark
            chat={{ status: "waiting", unread: true, working: false }}
            size={size}
          />
        </div>,
      );
      const boxOf = (selector: string) =>
        container.querySelector(selector)?.getBoundingClientRect();
      const dot = boxOf("[data-chat-mark]");
      const badge = boxOf("[data-chat-badge]");
      expect(boxOf("[data-chat-type]")?.height).toBe(size);
      expect(boxOf("[data-chat-badge] svg")?.height).toBe(badge?.height);
      expect(badge?.top).toBeGreaterThanOrEqual((dot?.bottom ?? 0) + 2);
    },
  );
});
