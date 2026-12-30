import { renderInBrowser } from "@/tests/render-browser";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
  type TranscriptMessage,
  type UnfinishedRun,
} from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ScheduleBar, useScheduleBar } from "./schedule-bar";
import { Toaster } from "./ui/toaster";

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
  /** Whether the system opens the app at login. */
  openAtLogin: true,
  /** The machine preferences, as the live route has them. */
  preferences: { openAtLoginOffered: false },
  schedule: undefined as unknown,
  /** The chats with a run that didn't finish. */
  unfinished: [] as unknown[],
}));

/** What a query route answers: the computer, login and preferences from `state`, the rest nothing. */
function answerOf(route: string): unknown {
  switch (route) {
    case "workspace.chats.computer": {
      return state.computer;
    }
    case "workspace.chats.live.unfinishedRuns": {
      return state.unfinished;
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

vi.mock("./window/chat-list-query", () => ({
  chatListOptions: () =>
    queryOptions({
      queryFn: () => [{ id: CHAT, schedule: state.schedule }],
      queryKey: ["chats"],
    }),
}));

const stop = vi.fn();

function Bar({
  isHidden,
  isWorking,
  messages,
}: {
  isHidden: boolean;
  isWorking: boolean;
  messages: readonly TranscriptMessage[];
}) {
  const bar = useScheduleBar({ chatId: CHAT, isWorking, messages });
  return (
    <ScheduleBar
      bar={bar}
      chatId={CHAT}
      isHidden={isHidden}
      isWorking={isWorking}
      onStop={stop}
    />
  );
}

function showBar({
  isHidden = false,
  isWorking = false,
  messages = [],
  toasts = false,
  width = 640,
}: {
  isHidden?: boolean;
  isWorking?: boolean;
  messages?: readonly TranscriptMessage[];
  toasts?: boolean;
  width?: number;
} = {}) {
  return renderInBrowser(
    <div style={{ paddingTop: 260, width }}>
      {toasts && <Toaster />}
      <Bar isHidden={isHidden} isWorking={isWorking} messages={messages} />
    </div>,
    { store: createStore() },
  );
}

/** Only what the bar reads of a message: who sent it, when, and its first part. */
function asked(at: Date, part: unknown): TranscriptMessage {
  return {
    metadata: { createdAt: at },
    parts: [part],
    role: "user",
  } as unknown as TranscriptMessage;
}

const today = (hour: number) => new Date(new Date().setHours(hour, 0, 0, 0));
const run = (at: Date, nudge?: number) =>
  asked(at, {
    data: { by: "schedule", name: "Flour prices", ...(nudge && { nudge }) },
    type: "data-scheduledRun",
  });
const words = (at: Date) => asked(at, { text: "Why?", type: "text" });

const button = (name: string) =>
  page.getByRole("button", { exact: true, name });
const openMenu = () => userEvent.click(button("Schedule menu"));
const names = () =>
  page
    .getByRole("menuitem")
    .elements()
    .map((item) => item.textContent);

beforeEach(() => {
  stop.mockClear();
  state.called = [];
  state.changes = [];
  state.computer = { here: true, name: "this computer" };
  state.openAtLogin = true;
  state.preferences = { openAtLoginOffered: false };
  state.schedule = GAME;
  state.unfinished = [];
});

/** The schedule once its only run is over. */
const OVER: Schedule = {
  ...GAME,
  rule: {
    ...GAME.rule,
    recurrenceOverrides: {},
    start: "2020-01-03T09:00:00",
  },
};

describe("the next run", () => {
  it("is named with Run Now and Pause, and the menu has the rest", async () => {
    await showBar();
    await expect.element(page.getByText(/^Last one Thu, Jan 3/)).toBeVisible();
    await expect.element(page.getByText("vs. Tampa Bay")).toBeVisible();
    await userEvent.click(button("Run Now"));
    await userEvent.click(button("Pause"));
    await openMenu();
    await expect
      .element(page.getByText("Once, Jan 3 at 9:00 AM", { exact: true }))
      .toBeVisible();
    expect(names()).toEqual([
      "Skip Thu, Jan 3, 2036",
      "Change Schedule…",
      "Stop Scheduling",
    ]);
    await userEvent.click(page.getByRole("menuitem", { name: /^Skip/ }));
    await expect
      .poll(() => state.changes)
      .toEqual([
        { kind: "pause" },
        { at: new Date(2036, 0, 3, 9).getTime(), kind: "skip" },
      ]);
    expect(state.called[0]).toBe("workspace.chats.runScheduleNow");
  });

  it("on another computer is named with it, with Run Once on This Computer in the menu", async () => {
    state.computer = { here: false, name: "Studio Mac" };
    await showBar();
    await expect
      .element(page.getByText(/^Last one .* on Studio Mac$/))
      .toBeVisible();
    expect(button("Run Now").elements()).toEqual([]);
    await openMenu();
    await expect
      .element(page.getByText("Once, Jan 3 at 9:00 AM on Studio Mac"))
      .toBeVisible();
    await userEvent.click(
      page.getByRole("menuitem", { name: "Run Once on This Computer" }),
    );
    await expect
      .poll(() => state.called)
      .toEqual(["workspace.chats.runScheduleNow"]);
  });

  it("moves here with Move Here, and Undo moves it back", async () => {
    state.computer = { here: false, name: "Studio Mac" };
    await showBar({ toasts: true });
    await userEvent.click(button("Move Here"));
    await userEvent.click(page.getByRole("button", { name: /^Undo/ }));
    await expect
      .poll(() => state.changes)
      .toEqual([{ kind: "move" }, { kind: "move", to: GAME.runsOn }]);
  });

  it("keeps its buttons' names where only their icons fit", async () => {
    await showBar({ width: 340 });
    await expect.element(button("Run Now")).toBeVisible();
    expect(
      button("Run Now").element().getBoundingClientRect().width,
    ).toBeLessThan(40);
  });
});

describe("a chat with nothing to show", () => {
  it("has no bar once the schedule has no run left", async () => {
    state.schedule = OVER;
    const { container, queryClient } = await showBar();
    await expect.poll(() => queryClient.getQueryData(["chats"])).toBeDefined();
    expect(container.textContent).toBe("");
  });

  it("loses the bar as it is archived", async () => {
    const { queryClient } = await showBar();
    await expect.element(button("Pause")).toBeVisible();
    queryClient.setQueryData(
      ["chats"],
      [{ archived: true, id: CHAT, schedule: GAME }],
    );
    await expect.element(button("Pause")).not.toBeInTheDocument();
  });

  it("has no bar while a card is up in its place", async () => {
    const { container, queryClient } = await showBar({ isHidden: true });
    await expect.poll(() => queryClient.getQueryData(["chats"])).toBeDefined();
    expect(container.textContent).toBe("");
  });
});

it("says Paused with the schedule in words, and Resume resumes it", async () => {
  state.schedule = { ...GAME, paused: true };
  await showBar();
  await expect.element(page.getByText("Paused", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Once, Jan 3 at 9:00 AM")).toBeVisible();
  await openMenu();
  expect(names()).toEqual(["Change Schedule…", "Stop Scheduling"]);
  await userEvent.keyboard("{Escape}");
  await userEvent.click(button("Resume"));
  await expect.poll(() => state.changes).toEqual([{ kind: "resume" }]);
});

describe("while the chat works", () => {
  it("says when the run started, its nudges left out, with only Stop", async () => {
    await showBar({
      isWorking: true,
      messages: [run(today(0)), run(new Date(), 1)],
    });
    await expect.element(page.getByText("Running")).toBeVisible();
    await expect.element(page.getByText("Started at 12:00 AM")).toBeVisible();
    expect(page.getByRole("button").elements()).toHaveLength(1);
    await userEvent.click(button("Stop"));
    expect(stop).toHaveBeenCalledOnce();
  });

  it("keeps the next run up while it answers the person, with no run to start", async () => {
    await showBar({
      isWorking: true,
      messages: [run(today(0)), words(new Date())],
    });
    await expect.element(page.getByText(/^Last one/)).toBeVisible();
    await expect.element(button("Run Now")).toBeDisabled();
  });
});

describe("the runs missed while the app was closed", () => {
  const at = new Date(2020, 0, 3, 9).getTime();
  const missed: UnfinishedRun = {
    chatId: CHAT,
    first: at,
    last: at,
    reason: "appClosed",
  };

  it("shows for a one-off whose only run was missed, and Run Now runs it", async () => {
    state.schedule = OVER;
    state.unfinished = [missed];
    await showBar();
    await expect
      .element(page.getByText("Didn’t run Fri, Jan 3, 2020 at 9:00 AM"))
      .toBeVisible();
    await expect
      .element(page.getByText("Instrument was closed."))
      .toBeVisible();
    expect(button("Pause").elements()).toEqual([]);
    await userEvent.click(button("Run Now"));
    await expect
      .poll(() => state.called)
      .toEqual(["workspace.chats.runMissed"]);
  });

  it("starts no second run while the one asked for waits to start", async () => {
    state.unfinished = [{ ...missed, progress: "starting" }];
    await showBar();
    await expect.element(page.getByText(/^Didn’t run/)).toBeVisible();
    await expect.element(button("Run Now")).toBeDisabled();
  });
});

describe("the runs another computer missed", () => {
  const missedBy = (missed: number): UnfinishedRun => ({
    chatId: CHAT,
    first: 0,
    last: 0,
    missed,
    reason: "otherComputer",
  });

  beforeEach(() => {
    state.computer = { here: false, name: "Studio Mac" };
  });

  it("are counted over the next run, with Move Here", async () => {
    state.unfinished = [missedBy(4)];
    await showBar();
    await expect
      .element(page.getByText("Studio Mac missed the last 4 runs"))
      .toBeVisible();
    await expect
      .element(page.getByText(/^Last one .* on Studio Mac$/))
      .toBeVisible();
    await expect.element(button("Move Here")).toBeVisible();
  });

  it("offer to run here where the schedule has no run left to move", async () => {
    state.unfinished = [missedBy(1)];
    state.schedule = OVER;
    await showBar();
    await userEvent.click(button("Run Once on This Computer"));
    await expect
      .poll(() => state.called)
      .toEqual(["workspace.chats.runScheduleNow"]);
  });
});

describe("the offer to open at login", () => {
  const OFFER = "Scheduled chats run only while Instrument is running.";

  it("shows over a schedule here while the app doesn't open at login, and Open at login turns it on", async () => {
    state.openAtLogin = false;
    await showBar();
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
    await showBar();
    await expect.element(button("Pause")).toBeVisible();
    await expect.element(page.getByText(OFFER)).not.toBeInTheDocument();
  });
});
