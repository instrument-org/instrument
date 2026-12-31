import { pageRequestAtom } from "@/client/atoms/page-requests";
import { scheduleInstructionsModalAtom } from "@/client/atoms/schedule-instructions-modal";
import { renderInBrowser } from "@/tests/render-browser";
import { workspaceDevice } from "@/tests/workspace-device";
import {
  type ChatId,
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
  type TranscriptMessage,
  type UnfinishedRun,
} from "@instrument-org/workspace/client";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { createStore, getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ScheduleBar, useScheduleBar } from "./schedule-bar";
import { Toaster } from "./ui/toaster";

const CHAT = ChatIdSchema.parse("2026-12-07-panthers-games");
const UPDATE_MEMORIES = ChatIdSchema.parse("update-memories-weekly");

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

/** The computer that runs the schedule, as the only one or as another. */
const RUNS_IT = { device: GAME.runsOn, name: "Studio Mac" };
const status = (state: "asleep" | "awake" | "closed") => ({
  since: 0,
  state,
  takesTasks: true,
  takesTurns: true,
});

/** The person at another computer than the one that runs the schedule, which stands as given. */
const awayFrom = (standing: ReturnType<typeof status>["state"]) => [
  workspaceDevice({
    device: "dev_MACB00K1",
    form: "laptop",
    name: "MacBook",
    thisDevice: true,
  }),
  workspaceDevice({ ...RUNS_IT, form: "desktop", state: status(standing) }),
];

const state = vi.hoisted(() => ({
  /** The cards the chat waits on the person with. */
  asks: [] as unknown[],
  /** The person's computers, as the live route lists them. */
  computers: [] as unknown[],
  /** The mutations called, by route. */
  called: [] as string[],
  /** What each change to the schedule asked for. */
  changes: [] as unknown[],
  /** The chats whose unfinished runs were skipped, by call. */
  skipped: [] as unknown[],
  /** Whether the system opens the app at login. */
  openAtLogin: true,
  /** The machine preferences, as the live route has them. */
  preferences: { openAtLoginOffered: false },
  schedule: undefined as unknown,
  /** The chats with a run that didn't finish. */
  unfinished: [] as unknown[],
}));

/** What a query route answers: the cards, computer, login and preferences from `state`, the rest nothing. */
function answerOf(route: string): unknown {
  switch (route) {
    case "workspace.chats.live.asks": {
      return state.asks;
    }
    case "workspace.devices.live": {
      return state.computers;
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
        if (route === "workspace.chats.skipUnfinished") {
          state.skipped.push(input);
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
      queryFn: () =>
        [CHAT, UPDATE_MEMORIES].map((id) => ({ id, schedule: state.schedule })),
      queryKey: ["chats"],
    }),
}));

const stop = vi.fn();

function Bar({
  chatId,
  hasQuestion,
  isWorking,
  messages,
}: {
  chatId: ChatId;
  hasQuestion: boolean;
  isWorking: boolean;
  messages: readonly TranscriptMessage[];
}) {
  const bar = useScheduleBar({ chatId, isWorking, messages });
  return (
    <ScheduleBar
      bar={bar}
      chatId={chatId}
      hasQuestion={hasQuestion}
      isWorking={isWorking}
      onStop={stop}
    />
  );
}

function showBar({
  chatId = CHAT,
  hasQuestion = false,
  isWorking = false,
  messages = [],
  toasts = false,
  width = 640,
}: {
  chatId?: ChatId;
  hasQuestion?: boolean;
  isWorking?: boolean;
  messages?: readonly TranscriptMessage[];
  toasts?: boolean;
  width?: number;
} = {}) {
  return renderInBrowser(
    <div style={{ paddingTop: 260, width }}>
      {toasts && <Toaster />}
      <Bar
        chatId={chatId}
        hasQuestion={hasQuestion}
        isWorking={isWorking}
        messages={messages}
      />
    </div>,
    { store: createStore() },
  );
}

/** Once every query has answered and the bar has drawn what they said. */
async function settled(queryClient: QueryClient) {
  await expect
    .poll(
      () =>
        queryClient.isFetching() === 0 && queryClient.getQueryData(["chats"]),
    )
    .toBeTruthy();
  for (let frame = 0; frame < 5; frame += 1) {
    await new Promise(requestAnimationFrame);
  }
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
  state.asks = [];
  state.called = [];
  state.changes = [];
  state.skipped = [];
  state.computers = [workspaceDevice({ ...RUNS_IT, thisDevice: true })];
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
      "All Scheduled Chats",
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

  it("opens the chat's instructions from beside its line", async () => {
    const { store } = await showBar();
    await userEvent.click(button("Instructions"));
    expect(store.get(scheduleInstructionsModalAtom)).toEqual({ chatId: CHAT });
  });

  it("on another computer is named with it, with Run Once on This Computer in the menu", async () => {
    state.computers = awayFrom("awake");
    await showBar();
    await expect
      .element(page.getByText("vs. Tampa Bay · Studio Mac"))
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

  it.each([
    { said: "Instrument is closed on Studio Mac", standing: "closed" },
    { said: "Studio Mac is asleep", standing: "asleep" },
  ] as const)(
    "says a computer that is $standing won't run it",
    async ({ said, standing }) => {
      state.computers = awayFrom(standing);
      await showBar();
      await expect.element(page.getByText(said)).toBeVisible();
      await expect.element(button("Move Here")).toBeVisible();
    },
  );

  it("moves to another computer from Runs On, which lists each with how it stands", async () => {
    const [laptop, studio] = awayFrom("closed");
    state.computers = [
      { ...laptop, thisDevice: false, state: status("awake") },
      { ...studio, thisDevice: true },
      workspaceDevice({
        device: "dev_0XDMACB0",
        name: "Old MacBook",
        runsSchedules: false,
        state: status("awake"),
      }),
    ];
    await showBar({ toasts: true });
    await expect
      .element(page.getByText(/^vs. Tampa Bay · This /))
      .toBeVisible();
    await openMenu();
    await userEvent.click(page.getByRole("menuitem", { name: "Runs On" }));
    const rows = page.getByRole("menuitemcheckbox");
    await expect.element(rows.first()).toBeVisible();
    expect(
      rows
        .elements()
        .map((row) => [
          row.textContent.replace(/This (Mac|PC|computer)$/, "This computer"),
          row.getAttribute("aria-checked"),
          row.hasAttribute("data-disabled"),
        ]),
    ).toEqual([
      ["MacBookAwake", "false", false],
      ["Studio MacThis computer", "true", false],
      ["Old MacBookNeeds an update", "false", true],
    ]);
    await userEvent.click(rows.first());
    await expect
      .element(page.getByText("Schedule moved to MacBook"))
      .toBeVisible();
    const undo = page.getByRole("button", { name: /^Undo/ });
    await userEvent.click(undo);
    await vi.waitFor(() => {
      expect(state.changes).toEqual([
        { kind: "move", to: "dev_MACB00K1" },
        { kind: "move", to: GAME.runsOn },
      ]);
    });
    // The page keeps its toasts from one test to the next.
    await expect.element(undo).not.toBeInTheDocument();
  });

  it("moves here with Move Here, and Undo moves it back", async () => {
    state.computers = awayFrom("awake");
    await showBar({ toasts: true });
    await userEvent.click(button("Move Here"));
    await userEvent.click(page.getByRole("button", { name: /^Undo/ }));
    await expect
      .poll(() => state.changes)
      .toEqual([{ kind: "move" }, { kind: "move", to: GAME.runsOn }]);
  });

  it("opens the Scheduled chats page from its menu", async () => {
    await showBar();
    await openMenu();
    await userEvent.click(
      page.getByRole("menuitem", { name: "All Scheduled Chats" }),
    );
    expect(getDefaultStore().get(pageRequestAtom)).toEqual({
      href: "/scheduled",
    });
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
    await settled(queryClient);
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

  it.each([
    ["a question", { hasQuestion: true }, []],
    ["a permission card", {}, [{ id: "ask", kind: "folder" }]],
  ])("has no bar while %s is up in its place", async (_, shown, asks) => {
    state.asks = asks;
    const { container, queryClient } = await showBar(shown);
    await settled(queryClient);
    expect(container.textContent).toBe("");
  });
});

it("says Paused with the schedule in words, and Resume resumes it", async () => {
  state.schedule = { ...GAME, paused: true };
  await showBar();
  await expect.element(page.getByText("Paused", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Once, Jan 3 at 9:00 AM")).toBeVisible();
  await openMenu();
  expect(names()).toEqual([
    "Change Schedule…",
    "All Scheduled Chats",
    "Stop Scheduling",
  ]);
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
    expect(
      page
        .getByRole("button")
        .elements()
        .map((each) => each.textContent),
    ).toEqual(["Instructions", "Stop"]);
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

  it.each([
    ["Skip This Run", at],
    ["Skip These Runs", at + 86_400_000],
  ])("has %s in place of skipping the next run", async (skip, last) => {
    state.unfinished = [{ ...missed, last }];
    await showBar();
    await openMenu();
    expect(names()).toEqual([
      skip,
      "Change Schedule…",
      "All Scheduled Chats",
      "Stop Scheduling",
    ]);
    await userEvent.click(page.getByRole("menuitem", { name: skip }));
    await expect.poll(() => state.skipped).toEqual([{ ids: [CHAT] }]);
    expect(state.changes).toEqual([]);
  });

  it("starts no second run while the one asked for waits to start", async () => {
    state.unfinished = [{ ...missed, progress: "starting" }];
    await showBar();
    await expect.element(page.getByText(/^Didn’t run/)).toBeVisible();
    await expect.element(page.getByText("Waiting to run")).toBeVisible();
    await expect.element(button("Run Now")).toBeDisabled();
  });
});

describe("a run the app closed on", () => {
  const cutOff: UnfinishedRun = {
    chatId: CHAT,
    first: today(0).getTime(),
    last: today(0).getTime(),
    partway: true,
    reason: "cutOff",
  };

  it("says when it stopped, and only Continue carries it on", async () => {
    state.unfinished = [cutOff];
    await showBar();
    await expect
      .element(page.getByText("Stopped partway today at 12:00 AM"))
      .toBeVisible();
    await expect
      .element(page.getByText("Instrument closed before it finished."))
      .toBeVisible();
    expect(button("Run Now").elements()).toEqual([]);
    expect(state.called).toEqual([]);
    await userEvent.click(button("Continue"));
    await expect
      .poll(() => state.called)
      .toEqual(["workspace.chats.runMissed"]);
  });

  it("is skipped from the menu, which has the Pause the bar leaves out", async () => {
    state.unfinished = [cutOff];
    await showBar();
    await openMenu();
    expect(names()).toEqual([
      "Skip This Run",
      "Pause",
      "Change Schedule…",
      "All Scheduled Chats",
      "Stop Scheduling",
    ]);
    await userEvent.click(page.getByRole("menuitem", { name: "Pause" }));
    await expect.poll(() => state.changes).toEqual([{ kind: "pause" }]);
    await openMenu();
    await userEvent.click(
      page.getByRole("menuitem", { name: "Skip This Run" }),
    );
    await expect.poll(() => state.skipped).toEqual([{ ids: [CHAT] }]);
  });

  it("has no Pause where the schedule has no run left", async () => {
    state.schedule = OVER;
    state.unfinished = [cutOff];
    await showBar();
    await openMenu();
    expect(names()).toEqual([
      "Skip This Run",
      "Change Schedule…",
      "All Scheduled Chats",
      "Stop Scheduling",
    ]);
  });

  it("is continued once", async () => {
    state.unfinished = [{ ...cutOff, progress: "starting" }];
    await showBar();
    await expect.element(page.getByText("Waiting to run")).toBeVisible();
    await expect.element(button("Continue")).toBeDisabled();
  });

  it("stays up until the run asked for has its message in the chat", async () => {
    state.unfinished = [{ ...cutOff, progress: "running" }];
    const before = await showBar({ messages: [run(today(0))] });
    await expect.element(button("Continue")).toBeDisabled();
    await before.unmount();
    await showBar({ messages: [run(today(0)), run(new Date(), 1)] });
    await expect.element(page.getByText(/^Last one /)).toBeVisible();
  });

  it("gives way to the next run once it is over with a question", async () => {
    state.unfinished = [{ ...cutOff, progress: "asking" }];
    await showBar();
    await expect.element(page.getByText(/^Last one /)).toBeVisible();
  });
});

it("shows the next run after one that failed, which its reply says", async () => {
  state.unfinished = [
    { chatId: CHAT, first: 0, last: 0, reason: "failed" },
  ] satisfies UnfinishedRun[];
  await showBar();
  await expect.element(page.getByText(/^Last one /)).toBeVisible();
});

describe("the runs another computer missed", () => {
  const missedBy = (missed: number): UnfinishedRun => ({
    chatId: CHAT,
    first: 0,
    last: missed - 1,
    missed,
    reason: "otherComputer",
  });

  beforeEach(() => {
    state.computers = awayFrom("awake");
  });

  it("are counted over the next run, with Move Here", async () => {
    state.unfinished = [missedBy(4)];
    await showBar();
    await expect
      .element(page.getByText("Studio Mac missed the last 4 runs"))
      .toBeVisible();
    await expect.element(page.getByText(/^Last one Thu, Jan 3/)).toBeVisible();
    await expect.element(button("Move Here")).toBeVisible();
    await openMenu();
    expect(names().slice(0, 2)).toEqual([
      "Skip These Runs",
      "Run Once on This Computer",
    ]);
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
  const OFFER = "Scheduled chats run only while Instrument is running";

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

  it("is only set aside by Dismiss, with opening at login left off", async () => {
    state.openAtLogin = false;
    await showBar();
    await userEvent.click(button("Dismiss"));
    await vi.waitFor(() => {
      expect(state.called).toEqual(["preferences.setOpenAtLoginOffered"]);
    });
  });

  it.each([
    ["the app opens at login", { openAtLogin: true, offered: false }],
    ["the offer was answered", { openAtLogin: false, offered: true }],
  ])("shows nothing once %s", async (_, { offered, openAtLogin }) => {
    state.openAtLogin = openAtLogin;
    state.preferences = { openAtLoginOffered: offered };
    const { queryClient } = await showBar();
    await settled(queryClient);
    await expect.element(button("Pause")).toBeVisible();
    await expect.element(page.getByText(OFFER)).not.toBeInTheDocument();
  });

  it("isn't made over the app's own Update memories chat", async () => {
    state.openAtLogin = false;
    const { queryClient } = await showBar({ chatId: UPDATE_MEMORIES });
    await settled(queryClient);
    await expect.element(button("Pause")).toBeVisible();
    await expect.element(page.getByText(OFFER)).not.toBeInTheDocument();
  });
});
