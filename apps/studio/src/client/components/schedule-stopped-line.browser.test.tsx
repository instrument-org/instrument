import { renderInBrowser } from "@/tests/render-browser";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ScheduleStoppedLine } from "./schedule-stopped-line";

const CHAT = ChatIdSchema.parse("2026-12-07-panthers-games");

const SCHEDULE: Schedule = {
  name: "Panthers home games",
  paused: false,
  rule: { start: "2036-01-03T09:00:00", timeZone: "America/New_York" },
  runsOn: DeviceIdSchema.parse("dev_7Q2M4K9X"),
};

const STOP: SessionMessageDataPart.ChatChangesDataPart = {
  by: "person",
  changes: [{ after: null, before: SCHEDULE, chat: CHAT, field: "schedule" }],
};

const state = vi.hoisted(() => ({
  schedule: undefined as unknown,
  undo: vi.fn(() => Promise.resolve({ skipped: 0, undone: 1 })),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: {
        undoChanges: { mutationOptions: () => ({ mutationFn: state.undo }) },
      },
    },
  }),
}));

vi.mock("./window/chat-list-query", () => ({
  chatListOptions: () =>
    queryOptions({
      queryFn: () => [{ id: CHAT, schedule: state.schedule }],
      queryKey: ["chats"],
    }),
}));

describe("the schedule stopped line", () => {
  it.each([
    ["the last turn, with no schedule since", true, true, undefined],
    ["an earlier turn", false, false, undefined],
    ["a chat scheduled again since", false, true, SCHEDULE],
  ])("on %s, offers Undo: %s", async (_case, offered, isLast, schedule) => {
    state.schedule = schedule;
    await renderInBrowser(
      <ScheduleStoppedLine chatId={CHAT} data={STOP} isLast={isLast} />,
    );
    await expect.element(page.getByText("Schedule stopped")).toBeVisible();
    await expect
      .poll(() => page.getByRole("button", { name: "Undo" }).elements().length)
      .toBe(offered ? 1 : 0);
  });

  it("puts the schedule back with Undo, and goes", async () => {
    state.schedule = undefined;
    await renderInBrowser(
      <ScheduleStoppedLine chatId={CHAT} data={STOP} isLast />,
    );
    await userEvent.click(page.getByRole("button", { name: "Undo" }));
    expect(state.undo).toHaveBeenCalledWith(
      { changes: STOP.changes },
      expect.anything(),
    );
    await expect
      .element(page.getByText("Schedule stopped"))
      .not.toBeInTheDocument();
  });

  it("shows nothing once undone", async () => {
    await renderInBrowser(
      <ScheduleStoppedLine
        chatId={CHAT}
        data={{ ...STOP, undone: { at: "2026-12-07T10:00:00Z", skipped: 0 } }}
        isLast
      />,
    );
    expect(page.getByText("Schedule stopped").elements()).toHaveLength(0);
  });
});
