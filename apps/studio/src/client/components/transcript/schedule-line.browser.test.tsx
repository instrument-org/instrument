import { renderInBrowser } from "@/tests/render-browser";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
} from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { Toaster } from "../ui/toaster";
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
  /** The mutations called, by route. */
  called: [] as string[],
  /** What each change to the schedule asked for. */
  changes: [] as unknown[],
  /** How many runs the other computer missed. */
  missedElsewhere: 0,
  /** The chats that missed a run while the app was closed. */
  missed: [] as unknown[],
  /** Whether the system opens the app at login. */
  openAtLogin: true,
  /** The machine preferences, as the live route has them. */
  preferences: { openAtLoginOffered: false },
  schedule: undefined as unknown,
}));

/** What a query route answers: the computer, login and preferences from `state`, the rest nothing. */
function answerOf(route: string): unknown {
  switch (route) {
    case "workspace.chats.computer": {
      return state.computer;
    }
    case "workspace.chats.missedElsewhere": {
      return { missed: state.missedElsewhere };
    }
    case "workspace.chats.live.missedRuns": {
      return state.missed;
    }
    case "preferences.openAtLogin": {
      return state.openAtLogin;
    }
    case "preferences.live.get": {
      return state.preferences;
    }
    default: {
      return null;
    }
  }
}

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        state.called.push(route);
        if (route === "workspace.chats.changeSchedule") {
          state.changes.push((input as { change: unknown }).change);
          return { before: state.schedule };
        }
        return true;
      },
      query: answerOf,
    },
  ),
}));

vi.mock("../window/chat-list-query", () => ({
  chatListOptions: () =>
    queryOptions({
      queryFn: () => [{ id: CHAT, schedule: state.schedule }],
      queryKey: ["chats"],
    }),
}));

function showLine({ toasts = false } = {}) {
  const store = createStore();
  return renderInBrowser(
    <>
      {toasts && <Toaster />}
      <MessageScrollerProvider>
        <MessageScroller style={{ height: 400 }}>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <ScheduleLine chatId={CHAT} />
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </>,
    { store },
  );
}

beforeEach(() => {
  state.called = [];
  state.changes = [];
  state.computer = { here: true, name: "this computer" };
  state.missed = [];
  state.missedElsewhere = 0;
  state.openAtLogin = true;
  state.preferences = { openAtLoginOffered: false };
  state.schedule = GAME;
});

describe("the waiting bubble", () => {
  it.each([true, false])(
    "names the run's date, and offers to run it here by the words for where it runs (here: %s)",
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
        page.getByRole("menuitem", { name: /^Run/ }).element().textContent,
      ).toBe(here ? "Run Now" : "Run Once on This Computer");
    },
  );

  it("moves a schedule another computer runs here, with Undo that moves it back", async () => {
    state.computer = { here: false, name: "Studio Mac" };
    await showLine({ toasts: true });
    await userEvent.click(page.getByRole("button", { name: "vs. Tampa Bay" }));
    await userEvent.click(
      page.getByRole("menuitem", { name: "Move to This Computer" }),
    );
    await userEvent.click(page.getByRole("button", { name: /^Undo/ }));
    await expect
      .poll(() => state.changes)
      .toEqual([{ kind: "move" }, { kind: "move", to: GAME.runsOn }]);
  });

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

  it("goes when the chat is archived", async () => {
    const { queryClient } = await showLine();
    const bubble = page.getByText("vs. Tampa Bay");
    await expect.element(bubble).toBeVisible();
    queryClient.setQueryData(
      ["chats"],
      [{ archived: true, id: CHAT, schedule: GAME }],
    );
    await expect.element(bubble).not.toBeInTheDocument();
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

describe("the runs missed while the app was closed", () => {
  const SAID = "Didn’t run Fri, Jan 3, 2020 at 9:00 AM. Instrument was closed.";
  const at = new Date(2020, 0, 3, 9).getTime();
  const missed = { chatId: CHAT, first: at, isStarting: false, last: at };

  it("shows for a one-off whose only run was missed, and Run Now runs it", async () => {
    state.schedule = {
      ...GAME,
      rule: {
        ...GAME.rule,
        recurrenceOverrides: {},
        start: "2020-01-03T09:00:00",
      },
    };
    state.missed = [missed];
    await showLine();
    await expect.element(page.getByText(SAID)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Run Now" }));
    await vi.waitFor(() => {
      expect(state.called).toEqual(["workspace.chats.runMissed"]);
    });
  });

  it("stands above the next run, with no Run Now while its run waits to start", async () => {
    state.missed = [{ ...missed, isStarting: true }];
    await showLine();
    const line = page.getByText(SAID);
    const bubble = page.getByRole("button", { name: "vs. Tampa Bay" });
    await expect.element(line).toBeVisible();
    await expect.element(bubble).toBeVisible();
    expect(line.element().getBoundingClientRect().bottom).toBeLessThan(
      bubble.element().getBoundingClientRect().top,
    );
    expect(page.getByRole("button", { name: "Run Now" }).elements()).toEqual(
      [],
    );
  });
});

describe("the runs another computer missed", () => {
  it("are counted in one line, with Move here", async () => {
    state.computer = { here: false, name: "Studio Mac" };
    state.missedElsewhere = 4;
    await showLine();
    await expect
      .element(page.getByText("Studio Mac missed the last 4 runs"))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Move here" }));
    await expect.poll(() => state.changes).toEqual([{ kind: "move" }]);
  });

  it("offer to run here where the schedule has no run left to move", async () => {
    state.computer = { here: false, name: "Studio Mac" };
    state.missedElsewhere = 1;
    state.schedule = {
      ...GAME,
      rule: {
        ...GAME.rule,
        recurrenceOverrides: {},
        start: "2020-01-03T09:00:00",
      },
    };
    await showLine();
    await userEvent.click(
      page.getByRole("button", { name: "Run Once on This Computer" }),
    );
    await expect
      .poll(() => state.called)
      .toEqual(["workspace.chats.runScheduleNow"]);
  });
});

describe("the offer to open at login", () => {
  const OFFER = "Scheduled chats run only while Instrument is running.";

  it("shows under a schedule here while the app doesn't open at login, and Open at login turns it on", async () => {
    state.openAtLogin = false;
    await showLine();
    await expect.element(page.getByText(OFFER)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Open at login" }));
    await vi.waitFor(() => {
      expect(state.called).toEqual([
        "preferences.setOpenAtLogin",
        "preferences.setOpenAtLoginOffered",
      ]);
    });
  });

  it.each([
    ["the app opens at login", { openAtLogin: true, offered: false }],
    ["the offer was answered", { openAtLogin: false, offered: true }],
  ])("shows nothing once %s", async (_, { offered, openAtLogin }) => {
    state.openAtLogin = openAtLogin;
    state.preferences = { openAtLoginOffered: offered };
    await showLine();
    await expect.element(page.getByText("vs. Tampa Bay")).toBeVisible();
    await expect.element(page.getByText(OFFER)).not.toBeInTheDocument();
  });
});
