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

/** What the mark shows: its icon or the spinner, then its dot. */
async function shownBy(chat: Partial<Chat>) {
  const { container } = await renderInBrowser(
    <ChatMark
      chat={{ status: "idle", unread: false, working: false, ...chat }}
    />,
  );
  return [
    container
      .querySelector("[data-icon-shape]")
      ?.getAttribute("data-icon-shape"),
    container.querySelector("[data-chat-working]") ? "spinner" : undefined,
    container.querySelector("[data-icon-dot]")?.getAttribute("data-icon-dot"),
  ].filter((each) => each !== undefined && each !== null);
}

describe("a chat's mark", () => {
  it.each<[string, Partial<Chat>, string[]]>([
    ["a plain chat", {}, ["chat"]],
    ["a branch", { branched: true }, ["branch"]],
    ["a scheduled branch", { branched: true, schedule: DAILY }, ["scheduled"]],
    ["a paused schedule", { schedule: { ...DAILY, paused: true } }, ["paused"]],
    ["a schedule with no run left", { schedule: RAN }, ["chat"]],
    ["a chat with a reply unseen", { unread: true }, ["chat", "unread"]],
    [
      "a scheduled chat that failed, unread",
      { schedule: DAILY, status: "failed", unread: true },
      ["scheduled", "stopped"],
    ],
    [
      "a branch at its limit",
      { branched: true, status: "limited" },
      ["branch", "stopped"],
    ],
    [
      "a scheduled chat asking, unread, while a task of it works",
      { schedule: DAILY, status: "waiting", unread: true, working: true },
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

  it.each<[string, Partial<Chat>]>([
    ["chat", {}],
    ["branch", { branched: true }],
    ["scheduled", { schedule: DAILY }],
    ["paused", { schedule: { ...DAILY, paused: true } }],
  ])("ends the %s icon's lines clear of its dot", async (_shape, chat) => {
    const { container } = await renderInBrowser(
      <ChatMark
        chat={{ status: "idle", unread: true, working: false, ...chat }}
      />,
    );
    const svg = container.querySelector("svg");
    const dot = container.querySelector("[data-icon-dot] circle");
    if (!svg || !dot) {
      throw new Error("no icon");
    }
    const box = dot.getBoundingClientRect();
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // How far the nearest of the icon's ink is past the dot's edge, in the
    // icon's units, looking out from the dot in every direction.
    const unit = svg.getBoundingClientRect().width / 256;
    let clear = 0;
    const isInked = (reach: number) =>
      Array.from({ length: 72 }, (_, turn) => (turn * Math.PI) / 36).some(
        (angle) =>
          [...svg.querySelectorAll("path")].some((path) => {
            const matrix = path.getScreenCTM()?.inverse();
            const point = new DOMPoint(
              middle.x + Math.cos(angle) * reach,
              middle.y + Math.sin(angle) * reach,
            ).matrixTransform(matrix);
            return path.isPointInStroke(point);
          }),
      );
    while (clear < 40 && !isInked(box.width / 2 + clear * unit)) {
      clear += 1;
    }
    expect(clear).toBeGreaterThanOrEqual(14);
    expect(clear).toBeLessThan(40);
  });

  it.each<[string, Partial<Chat>]>([
    ["chat", {}],
    ["scheduled", { schedule: DAILY }],
    ["paused", { schedule: { ...DAILY, paused: true } }],
  ])(
    "closes the spinner's ring into the %s icon, with or without its dot by then",
    async (_shape, chat) => {
      const mark = (state: Pick<Chat, "status" | "unread" | "working">) => (
        <ChatMark chat={{ ...chat, ...state }} />
      );
      const { container, rerender } = await renderInBrowser(
        mark({ status: "working", unread: false, working: true }),
      );
      await rerender(mark({ status: "idle", unread: true, working: false }));
      const path = container.querySelector("[data-icon-shape] path");
      const closing = path
        ?.getAnimations()
        .find((each) => !(each instanceof CSSTransition));
      if (!path || !closing) {
        throw new Error("nothing closes");
      }
      const drawnAt = (time: number) => {
        closing.currentTime = time;
        return getComputedStyle(path).getPropertyValue("d");
      };
      closing.pause();
      const drawings = [0, 100, 200].map(drawnAt);
      // Eased between, where drawings that don't match would swap.
      expect(new Set(drawings).size).toBe(3);
      // Read as it ended, so its dot goes while the ring still closes.
      await rerender(mark({ status: "idle", unread: false, working: false }));
      for (const each of path.getAnimations()) {
        if (each !== closing) {
          each.finish();
        }
      }
      const { container: still } = await renderInBrowser(
        mark({ status: "idle", unread: false, working: false }),
      );
      const whole = still.querySelector("[data-icon-shape] path");
      if (!whole) {
        throw new Error("no icon");
      }
      const points = (drawing: string) =>
        (drawing.match(/-?[\d.]+/g) ?? []).map(Number);
      const landing = points(drawnAt(319.99));
      const rest = points(getComputedStyle(whole).getPropertyValue("d"));
      expect(landing).toHaveLength(rest.length);
      for (const [index, point] of landing.entries()) {
        expect(point).toBeCloseTo(rest[index] ?? Number.NaN, 0);
      }
    },
  );

  it("is the size asked for in a row that sizes its icons", async () => {
    const { container } = await renderInBrowser(
      <div className="[&_svg:not([class*='size-'])]:size-4">
        <ChatMark
          chat={{ status: "waiting", unread: true, working: false }}
          size={14}
        />
      </div>,
    );
    expect(container.querySelector("svg")?.getBoundingClientRect().height).toBe(
      14,
    );
  });
});
