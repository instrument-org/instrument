import { renderInBrowser } from "@/tests/render-browser";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
} from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { ScheduleLine } from "./schedule-line";

const CHAT = ChatIdSchema.parse("2026-12-07-panthers-games");

/**
 * One game, years ahead, named for itself, in this computer's zone so its
 * words name none.
 */
const GAME: Schedule = {
  name: "Panthers home games",
  paused: false,
  rule: {
    recurrenceOverrides: { "2036-01-03T09:00:00": { title: "vs. Tampa Bay" } },
    start: "2036-01-03T09:00:00",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
  runsOn: DeviceIdSchema.parse("dev_7Q2M4K9X"),
};

const state = vi.hoisted(() => ({
  /** What the schedule's computer route answers. */
  computer: { here: true, name: "this computer" },
  schedule: undefined as unknown,
}));

/** Any `rpcClient` path: the computer route answers `state.computer`, the rest nothing. */
function rpcPath(path: string[]): unknown {
  const options = () => ({
    queryFn: () =>
      path.join(".") === "workspace.chats.scheduleComputer"
        ? state.computer
        : null,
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
      queryFn: () => [{ id: CHAT, schedule: state.schedule }],
      queryKey: ["chats"],
    }),
}));

function showLine() {
  return renderInBrowser(
    <MessageScrollerProvider>
      <MessageScroller style={{ height: 400 }}>
        <MessageScrollerViewport>
          <MessageScrollerContent>
            <ScheduleLine chatId={CHAT} />
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>,
  );
}

beforeEach(() => {
  state.schedule = GAME;
});

describe("the waiting bubble", () => {
  it.each([true, false])(
    "names the run's date, and offers Run Now only on the schedule's computer (here: %s)",
    async (here) => {
      state.computer = { here, name: "Studio Mac" };
      await showLine();
      const bubble = page.getByRole("button", { name: "vs. Tampa Bay" });
      await expect.element(bubble).toBeVisible();
      await expect
        .poll(
          () => page.getByText(/^Last one .* on Studio Mac$/).elements().length,
        )
        .toBe(here ? 0 : 1);
      await userEvent.click(bubble);
      await expect.element(page.getByText("Panthers home games")).toBeVisible();
      await expect
        .element(
          page.getByText(
            here
              ? "Once, Jan 3 at 9:00 AM"
              : "Once, Jan 3 at 9:00 AM on Studio Mac",
            { exact: true },
          ),
        )
        .toBeVisible();
      expect(
        page.getByRole("menuitem", { name: "Run Now" }).elements(),
      ).toHaveLength(here ? 1 : 0);
    },
  );

  it("shows Skip in place of a coming run's time under the pointer", async () => {
    state.computer = { here: true, name: "this computer" };
    await showLine();
    await userEvent.click(page.getByRole("button", { name: "vs. Tampa Bay" }));
    const run = page.getByRole("menuitem", { name: /vs\. Tampa Bay/ });
    await expect.element(run.getByText("Skip")).not.toBeVisible();
    await userEvent.hover(run);
    await expect.element(run.getByText("Skip")).toBeVisible();
  });

  it("shows nothing once the schedule has no run left", async () => {
    state.schedule = {
      ...GAME,
      rule: {
        ...GAME.rule,
        recurrenceOverrides: {},
        start: "2020-01-03T09:00:00",
      },
    };
    const { container, queryClient } = await showLine();
    await expect.poll(() => queryClient.getQueryData(["chats"])).toBeDefined();
    expect(container.textContent).toBe("");
  });

  it("says Paused over a paused schedule, with Resume beside it", async () => {
    state.schedule = { ...GAME, paused: true };
    await showLine();
    await expect
      .element(page.getByText("Paused", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Resume" }))
      .toBeVisible();
  });
});
