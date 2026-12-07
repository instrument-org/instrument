import { renderInBrowser } from "@/tests/render-browser";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
} from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { ScheduleLine } from "./schedule-line";

const CHAT = ChatIdSchema.parse("2026-12-07-morning-news");

const SCHEDULE: Schedule = {
  name: "Every morning",
  paused: false,
  rule: {
    recurrenceRules: [{ frequency: "daily" }],
    start: "2026-12-07T08:00:00",
    timeZone: "America/New_York",
  },
  runsOn: DeviceIdSchema.parse("dev_7Q2M4K9X"),
};

/** What the schedule's computer route answers: whether it is this one, and its name. */
const computer = vi.hoisted(() => ({ here: true, name: "this computer" }));

/** Any `rpcClient` path: the computer route answers `computer`, the rest nothing. */
function rpcPath(path: string[]): unknown {
  const options = () => ({
    queryFn: () =>
      path.join(".") === "workspace.chats.scheduleComputer" ? computer : null,
    queryKey: path,
  });
  const end: Record<string, unknown> = {
    mutationOptions: () => ({ mutationFn: () => Promise.resolve() }),
    queryOptions: options,
  };
  return new Proxy(end, {
    get: (target, key) =>
      typeof key === "string" && key in target
        ? target[key]
        : rpcPath([...path, String(key)]),
  });
}

vi.mock("@/client/rpc/client", () => ({ rpcClient: rpcPath([]) }));

vi.mock("../window/chat-list-query", () => ({
  chatListOptions: () =>
    queryOptions({
      queryFn: () => [{ id: CHAT, schedule: SCHEDULE }],
      queryKey: ["chats"],
    }),
}));

describe("the schedule line", () => {
  it.each([true, false])(
    "offers Run Now only on the computer the schedule runs on (here: %s)",
    async (here) => {
      Object.assign(computer, { here, name: "Studio Mac" });
      await renderInBrowser(
        <MessageScrollerProvider>
          <MessageScroller style={{ height: 400 }}>
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <ScheduleLine chatId={CHAT} turn={undefined} />
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>,
      );
      const line = page.getByRole("button", { name: /^Every morning/ });
      await expect.element(line).toBeVisible();
      await expect
        .poll(() => line.element().textContent?.includes("runs on Studio Mac"))
        .toBe(!here);
      await userEvent.click(line);
      await expect
        .element(page.getByRole("menuitem", { name: "Pause" }))
        .toBeVisible();
      expect(
        page.getByRole("menuitem", { name: "Run Now" }).elements(),
      ).toHaveLength(here ? 1 : 0);
    },
  );
});
