import { workspaceDevice } from "@/tests/workspace-device";
import {
  type Schedule,
  type UnfinishedRun,
} from "@instrument-org/workspace/client";
import {
  QueryClient,
  QueryClientProvider,
  queryOptions,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { Temporal } from "temporal-polyfill";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { WindowContext, type WindowContextValue } from "./context";
import { ScheduledPage } from "./scheduled-page";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const state = vi.hoisted(() => ({
  called: [] as [string, unknown][],
  chats: [] as unknown[],
  runs: [] as unknown[],
  signedOut: [] as unknown[],
  computers: [] as unknown[],
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        state.called.push([route, input]);
        return null;
      },
      query: (route) => {
        switch (route) {
          case "notices.live.signedOut": {
            return state.signedOut;
          }
          case "workspace.devices.live": {
            return state.computers;
          }
          case "workspace.chats.live.unfinishedRuns": {
            return state.runs;
          }
          default: {
            return undefined;
          }
        }
      },
    },
  ),
}));
vi.mock("./chat-list-query", () => ({
  chatListOptions: () =>
    queryOptions({ queryFn: () => state.chats, queryKey: ["chats"] }),
}));

const HOUR_MS = 60 * 60 * 1000;
const HERE = workspaceDevice({
  device: "dev_MACB00K1",
  name: "Nora’s MacBook",
  thisDevice: true,
});
const IMAC = "dev_1MAC1MAC" as Schedule["runsOn"];
const daily = {
  recurrenceRules: [{ frequency: "daily" as const }],
  start: "2026-01-01T08:00:00",
  // The computer's own zone, which the words leave out.
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
};
const chat = (title: string, schedule: Partial<Schedule> = {}, rest = {}) => ({
  archived: false,
  id: title,
  schedule: {
    name: title,
    paused: false,
    rule: daily,
    runsOn: HERE.device,
    ...schedule,
  },
  status: "idle",
  title,
  unread: false,
  ...rest,
});
const run = (chatId: string, rest: Partial<UnfinishedRun> = {}, ago = 1) => ({
  chatId,
  first: Date.now() - ago * HOUR_MS,
  last: Date.now() - ago * HOUR_MS,
  reason: "appClosed",
  ...rest,
});

async function show() {
  const window = {
    ask: vi.fn(),
    openScreen: vi.fn(),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      {/* `as`: the page asks the window for these alone. */}
      <WindowContext value={window as unknown as WindowContextValue}>
        <ScheduledPage />
      </WindowContext>
    </QueryClientProvider>,
  );
  await screen.findAllByRole("heading", { level: 2 });
  return window;
}

/** Presses a control, and waits for what it asked to go out. */
const press = (control: HTMLElement) =>
  act(async () => {
    fireEvent.click(control);
    await new Promise((resolve) => setTimeout(resolve));
  });

/** What the person's presses asked for. */
const asked = () =>
  state.called.filter(([route]) => route !== "missedRuns.answer");

/** The titles of a list's rows, in order. */
const titlesIn = (section: string) =>
  within(screen.getByRole("region", { name: section }))
    .getAllByRole("listitem")
    .map((row) =>
      state.chats
        .map((each) => (each as { title: string }).title)
        .find((title) => row.textContent.includes(title)),
    );

/** Another of the person's computers, which stands as given. */
const imac = (standing: "asleep" | "awake" | "closed") =>
  workspaceDevice({
    device: IMAC,
    name: "Nora’s iMac",
    state: { since: 0, state: standing, takesTasks: true, takesTurns: true },
  });

beforeEach(() => {
  state.computers = [HERE];
  state.called = [];
  state.chats = [];
  state.runs = [];
  state.signedOut = [];
});
afterEach(cleanup);

it("lists every scheduled chat, soonest first and the paused ones last, leaving out one with no run left", async () => {
  const later = new Date(Date.now() + 48 * HOUR_MS).toISOString().slice(0, 19);
  state.chats = [
    chat("Holiday hours", { paused: true }),
    chat("New reviews", { rule: { start: later, timeZone: "UTC" } }),
    chat("Flour prices"),
    chat("Rye order", {
      rule: { start: "2026-01-01T08:00:00", timeZone: "UTC" },
    }),
  ];
  await show();
  expect(titlesIn("3 scheduled chats")).toEqual([
    "Flour prices",
    "New reviews",
    "Holiday hours",
  ]);
  await press(screen.getByRole("button", { name: "Resume: Holiday hours" }));
  expect(state.called).toEqual([
    [
      "workspace.chats.changeSchedule",
      { change: { kind: "resume" }, id: "Holiday hours" },
    ],
  ]);
});

/** The lines under the titles of the scheduled chats, in order. */
const linesIn = (section: string) =>
  within(screen.getByRole("region", { name: section }))
    .getAllByRole("listitem")
    .map((row) => row.querySelector("button span span + span")?.textContent);

it("names no computer while this is the only one", async () => {
  state.chats = [chat("Flour prices"), chat("Holiday hours", { paused: true })];
  await show();
  expect(linesIn("2 scheduled chats")).toEqual([
    "Every day at 8:00 AM",
    "Paused",
  ]);
});

it("says a closed computer won't run its chats, and moves them all here at once", async () => {
  state.computers = [HERE, imac("closed")];
  state.chats = [
    chat("Flour prices", { runsOn: IMAC }),
    chat("New reviews", { runsOn: IMAC }),
    chat("Sort screenshots"),
    chat("Holiday hours", { paused: true, runsOn: IMAC }),
  ];
  await show();
  expect(linesIn("4 scheduled chats")).toEqual([
    "Instrument is closed on Nora’s iMac",
    "Instrument is closed on Nora’s iMac",
    expect.stringMatching(/^Every day at 8:00 AM on this /),
    "Paused on Nora’s iMac",
  ]);
  await press(screen.getByRole("button", { name: "Move All 2 Here" }));
  expect(state.called).toEqual(
    ["Flour prices", "New reviews"].map((id) => [
      "workspace.chats.changeSchedule",
      { change: { kind: "move" }, id },
    ]),
  );
});

/** Six runs of six chats, one for each way a row reads. */
function sixUnfinished() {
  state.computers = [HERE, imac("awake")];
  const past = { start: "2026-01-01T08:00:00", timeZone: "UTC" };
  state.chats = [
    chat("Flour prices"),
    chat("Unpaid invoices"),
    chat("Call about rye", { rule: past }),
    chat("Supplier news", {}, { status: "limited" }),
    chat("New reviews"),
    chat("Weekend orders", { runsOn: IMAC }),
  ];
  state.signedOut = [{ id: "nora", type: "chatgpt-account" }];
  state.runs = [
    run("Weekend orders", { reason: "otherComputer" }, 1),
    run(
      "New reviews",
      {
        provider: { id: "nora", type: "chatgpt-account" },
        reason: "refused",
        refusal: "sign-in",
      },
      2,
    ),
    run("Supplier news", { reason: "refused", refusal: "usage" }, 6),
    run("Call about rye", {}, 5),
    run("Unpaid invoices", { partway: true, reason: "cutOff" }, 4),
    run("Flour prices", {}, 3),
  ];
}

it("checks the repeating chats to begin with, and runs the ones checked", async () => {
  sixUnfinished();
  await show();
  // The launch's message about them goes.
  expect(state.called).toEqual([["missedRuns.answer", { answer: "close" }]]);
  expect(titlesIn("Didn’t finish")).toEqual([
    "Flour prices",
    "Unpaid invoices",
    "Call about rye",
    "Supplier news",
    "Weekend orders",
    "New reviews",
  ]);
  const isChecked = (title: string) =>
    screen
      .getByRole("checkbox", { name: `Run ${title}` })
      .getAttribute("aria-checked");
  expect(
    ["Flour prices", "Unpaid invoices", "Call about rye", "Supplier news"].map(
      isChecked,
    ),
  ).toEqual(["true", "true", "false", "false"]);
  // The two whose fix is something else have no box, and say what it is.
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  screen.getByRole("button", { name: "Sign In: New reviews" });
  within(screen.getByRole("region", { name: "Didn’t finish" })).getByRole(
    "button",
    { name: "Move Here: Weekend orders" },
  );

  await press(screen.getByRole("checkbox", { name: "Run Flour prices" }));
  await press(screen.getByRole("checkbox", { name: "Run Call about rye" }));
  await press(screen.getByRole("button", { name: "Run 2 Chats" }));
  expect(asked()).toEqual([
    [
      "workspace.chats.runMissed",
      { ids: ["Unpaid invoices", "Call about rye"] },
    ],
  ]);
});

it("skips them all, the ones with no box included", async () => {
  sixUnfinished();
  await show();
  await press(screen.getByRole("button", { name: "Skip All" }));
  expect(asked()[0]?.[0]).toBe("workspace.chats.skipUnfinished");
  expect(asked()[0]?.[1]).toMatchObject({
    ids: { length: 6 },
  });
});

it("speaks of one chat alone as one", async () => {
  sixUnfinished();
  state.runs = [run("Flour prices")];
  await show();
  await press(screen.getByRole("button", { name: "Skip" }));
  expect(asked()).toEqual([
    ["workspace.chats.skipUnfinished", { ids: ["Flour prices"] }],
  ]);
});

it("offers one signed in again to run like any other", async () => {
  sixUnfinished();
  state.signedOut = [];
  await show();
  expect(
    screen
      .getByRole("checkbox", { name: "Run New reviews" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(
    screen.queryByRole("button", { name: "Sign In: New reviews" }),
  ).toBeNull();
});

it("says where each stands once some run, with buttons for the ones left", async () => {
  sixUnfinished();
  state.chats[1] = chat(
    "Unpaid invoices",
    {},
    {
      latest: { text: "Asking which customer to email first" },
      status: "waiting",
    },
  );
  state.runs = [
    run("Flour prices", { progress: "running" }),
    run("Unpaid invoices", { progress: "running", reason: "cutOff" }, 2),
    run("Supplier news", { progress: "starting" }, 3),
    run("Call about rye", {}, 4),
  ];
  const { openScreen } = await show();
  screen.getByText("Running");
  screen.getByText("Asking which customer to email first");
  screen.getByText("Waiting to run");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Skip All" })).toBeNull();

  for (const name of [
    "Stop: Flour prices",
    "Open: Unpaid invoices",
    "Skip: Supplier news",
    "Skip: Call about rye",
    "Run Now: Call about rye",
  ]) {
    await press(screen.getByRole("button", { name }));
  }
  expect(openScreen).toHaveBeenCalledWith("/chats/Unpaid%20invoices");
  expect(asked()).toEqual([
    ["workspace.session.stop", { id: "Flour prices" }],
    ["workspace.chats.skipUnfinished", { ids: ["Supplier news"] }],
    ["workspace.chats.skipUnfinished", { ids: ["Call about rye"] }],
    ["workspace.chats.runMissed", { ids: ["Call about rye"] }],
  ]);
});
