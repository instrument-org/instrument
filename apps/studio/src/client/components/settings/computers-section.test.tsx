import { type AppListItem as App } from "@instrument-org/workspace/client";
import { workspaceDevice } from "@/tests/workspace-device";
import { listedApp } from "@/tests/listed-app";
import { featuresAtom } from "@/client/atoms/features";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { act, cleanup, screen, within } from "@testing-library/react";
import { Temporal } from "temporal-polyfill";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../../tests/render";
import { chatListOptions } from "../window/chat-list-query";
import {
  ComputerPage,
  ComputersSection,
  computerRowLine,
  type WorkspaceDevice,
} from "./computers-section";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const NOW = new Date(2026, 11, 20, 14, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

const HERE = workspaceDevice({
  device: "dev_ST0D10XX",
  form: "desktop",
  name: "Studio",
  platform: "darwin",
  state: {
    app: "3.1.8",
    since: NOW - DAY,
    state: "awake",
    takesTasks: true,
    takesTurns: true,
  },
  thisDevice: true,
});

const LAPTOP = workspaceDevice({
  device: "dev_MACB00K1",
  form: "laptop",
  models: [
    { id: "gpt-6", name: "GPT-6", provider: "openai" },
    {
      default: true,
      id: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      provider: "anthropic",
    },
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "anthropic" },
    { id: "grok-5", name: "Grok 5", provider: "xai" },
  ],
  name: "Laptop",
  platform: "darwin",
  state: {
    app: "3.1.8",
    busy: 1,
    power: "plugged-in",
    since: new Date(2026, 11, 20, 9, 46).getTime(),
    state: "awake",
    takesTasks: true,
    takesTurns: true,
  },
  thisDevice: false,
});

const ASLEEP: WorkspaceDevice = {
  ...LAPTOP,
  state: {
    app: "3.1.8",
    power: "battery",
    since: new Date(2026, 11, 12, 18, 0).getTime(),
    state: "asleep",
    takesTasks: true,
    takesTurns: true,
  },
};

const OLDER: WorkspaceDevice = {
  ...LAPTOP,
  state: {
    app: "3.1.2",
    since: NOW - DAY,
    state: "awake",
    takesTasks: false,
    takesTurns: false,
  },
};

describe("a computer's line in the list", () => {
  it.each([
    ["this computer", HERE, "This Mac"],
    ["another awake with turns running", LAPTOP, "Awake · Busy"],
    [
      "another awake with none",
      { ...LAPTOP, state: { ...LAPTOP.state!, busy: 0 } },
      "Awake",
    ],
    ["another asleep for days", ASLEEP, "Asleep since Dec 12"],
  ])("for %s", (_case, device, line) => {
    expect(computerRowLine(device, NOW)).toBe(line);
  });
});

/** An app of the workspace as the Apps list has it, with only what the page reads. */
function app(slug: string, name: string, status: App["status"]): App {
  // The list's own type asks for every field of the app's way in, which the
  // page reads none of.
  return listedApp({
    authKind: "oauth",
    credentialOrigin: `https://${slug}.example.com`,
    endpoint: `https://${slug}.example.com/mcp`,
    hasCredential: false,
    keys: [],
    name,
    slug,
    status,
    type: "mcp",
  }) as App;
}

/** A chat with a daily run at `hour`, UTC, on the laptop unless said otherwise. */
const scheduled = (title: string, hour: string, over: object = {}) => ({
  archived: false,
  id: title,
  schedule: {
    name: title,
    paused: false,
    rule: {
      recurrenceRules: [{ frequency: "daily" }],
      start: `2026-01-01T${hour}:00:00`,
      timeZone: "UTC",
    },
    runsOn: LAPTOP.device,
    ...over,
  },
  title,
});

function showPage({
  chats = [],
  computer,
  flag = true,
  running = [],
}: {
  chats?: object[];
  computer: WorkspaceDevice;
  flag?: boolean;
  running?: RPCOutput["workspace"]["devices"]["running"] extends AsyncIterable<
    infer Work
  >
    ? Work
    : never;
}) {
  const { queryClient, store } = renderWithProviders(
    <ComputerPage
      computer={computer}
      devices={[HERE, computer]}
      onBack={() => undefined}
    />,
  );
  act(() => {
    store.set(featuresAtom, {
      context_ring: false,
      frame_profiler: false,
      other_computers: flag,
      outside_links: false,
      chat_files: false,
      chat_times: false,
    });
    queryClient.setQueryData(chatListOptions().queryKey, chats as never);
    queryClient.setQueryData(rpcClient.preferences.getAppVersion.queryKey(), {
      version: "3.1.8",
    } as never);
    const input = { input: { device: computer.device } };
    queryClient.setQueryData(
      rpcClient.workspace.devices.running.experimental_liveOptions(input)
        .queryKey,
      running,
    );
    queryClient.setQueryData(
      rpcClient.workspace.apps.live.signInsOn.experimental_liveOptions(input)
        .queryKey,
      [
        {
          account: "sam@example.com",
          current: true,
          slug: "notion",
          status: "connected",
        },
        { current: true, slug: "slack", status: "connected" },
        { current: true, slug: "hubspot", status: "needs-sign-in" },
        { current: false, slug: "linear", status: "connected" },
      ],
    );
    queryClient.setQueryData(
      rpcClient.workspace.apps.live.list.experimental_liveOptions().queryKey,
      {
        apps: [
          app("notion", "Notion", "needs-sign-in"),
          app("slack", "Slack", "connected"),
          app("hubspot", "HubSpot", "needs-sign-in"),
          app("linear", "Linear", "needs-sign-in"),
        ],
        commandLines: [],
        foldersToChoose: [],
        invalid: [],
        removed: {},
        toSetUp: [],
        use: {},
      },
    );
  });
}

/** The row in the page whose title is `title`. */
function row(title: string): HTMLElement {
  const words = screen.getByText(title, { selector: "span" });
  const found = words.closest<HTMLElement>("[data-slot=settings-card] > *");
  if (!found) {
    throw new Error(`No row for ${title}`);
  }
  return found;
}

describe("the list of computers", () => {
  it("opens another computer's page only where there is something on it", async () => {
    const old = workspaceDevice({
      device: "dev_0XDPC000",
      name: "Old PC",
      platform: "win32",
      seenAt: NOW - 11 * DAY,
    });
    const { queryClient } = renderWithProviders(<ComputersSection />);
    const seed = (chats: object[]) => {
      act(() => {
        queryClient.setQueryData(chatListOptions().queryKey, chats as never);
        queryClient.setQueryData(
          rpcClient.workspace.devices.live.experimental_liveOptions().queryKey,
          [HERE, LAPTOP, old],
        );
      });
    };
    seed([]);
    expect(await screen.findByText("Old PC")).toBeDefined();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual([expect.stringMatching(/^Laptop/)]);
    seed([scheduled("Flour prices", "08", { runsOn: old.device })]);
    expect(
      await screen.findByRole("button", { name: /^Old PC/ }),
    ).toBeDefined();
  });
});

describe("a computer's page", () => {
  // The page reads the clock for "Since 9:46 AM", so pin it to the day the
  // fixtures are written for.
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows its state, version, the work it takes, what it runs, its apps and its models", async () => {
    showPage({
      computer: LAPTOP,
      running: [
        {
          at: NOW - 60_000,
          chatId: "chat_01KCYQ5J3E4WQ6R8T0V2X4Z6B8" as never,
          from: HERE.device as never,
          kind: "task",
          title: "Add reminders to the daily note",
        },
      ],
    });
    expect(await screen.findByText("Running now")).toBeDefined();
    expect(
      within(row("Awake")).getByText("Since 9:46 AM · Plugged in"),
    ).toBeDefined();
    expect(
      within(row("Instrument 3.1.8")).getByText("Same version as this Mac"),
    ).toBeDefined();
    expect(screen.getByText("Takes tasks and messages")).toBeDefined();
    expect(
      within(row("Add reminders to the daily note")).getByText(
        "Task sent from this Mac",
      ),
    ).toBeDefined();
    expect(
      within(row("4 models")).getByText(
        "Claude Sonnet 5.5, GPT-6, Claude Haiku 5.5 and 1 more",
      ),
    ).toBeDefined();
    expect(
      [...screen.getAllByText(/^(Notion|Slack|HubSpot|Linear)$/)].map(
        (name) => name.textContent,
      ),
    ).toEqual(["Notion", "Slack", "Linear", "HubSpot"]);
  });

  it("lists the scheduled chats it runs, soonest first and paused last, and says they wait while it is closed", async () => {
    const chats = [
      scheduled("Unpaid invoices", "09"),
      scheduled("Flour prices", "08"),
      scheduled("Holiday hours", "07", { paused: true }),
      scheduled("Runs here", "08", { runsOn: HERE.device }),
    ];
    const closed = "These won’t run until Instrument is open on Laptop.";
    const titles = () =>
      within(
        screen
          .getByRole("heading", { name: /^Scheduled chats/ })
          .closest("section")!,
      )
        .getAllByRole("button")
        .map((each) => each.textContent);
    showPage({ chats, computer: LAPTOP });
    await screen.findByText("Notion");
    expect(titles()).toEqual([
      expect.stringMatching(/^Flour prices.* at /),
      expect.stringMatching(/^Unpaid invoices.* at /),
      "Holiday hoursPaused",
    ]);
    expect(screen.queryByText(closed)).toBeNull();
    cleanup();

    showPage({
      chats,
      computer: { ...LAPTOP, state: { ...LAPTOP.state!, state: "closed" } },
    });
    expect(await screen.findByText(closed)).toBeDefined();
    cleanup();

    showPage({ computer: LAPTOP });
    await screen.findByText("Notion");
    expect(screen.queryByText("Scheduled chats")).toBeNull();
  });

  it("offers Connect here only for an app connected there, on its setup here, and not connected here", async () => {
    showPage({ computer: LAPTOP });
    await screen.findByText("Notion");
    expect(
      within(row("Notion")).getByText(
        "Connected as sam@example.com · Not connected on this Mac",
      ),
    ).toBeDefined();
    expect(
      within(row("Notion")).getByRole("button", { name: "Connect here" }),
    ).toBeDefined();
    expect(
      within(row("Slack")).getByText("Connected · Also on this Mac"),
    ).toBeDefined();
    for (const name of ["Slack", "HubSpot", "Linear"]) {
      expect(
        within(row(name)).queryByRole("button", { name: "Connect here" }),
      ).toBeNull();
    }
  });

  it("leaves out whether it takes tasks and messages with the Other Computers flag off", async () => {
    showPage({ computer: LAPTOP, flag: false });
    await screen.findByText("Notion");
    expect(screen.queryByText("Takes tasks and messages")).toBeNull();
  });

  it("says work sent while it sleeps waits a while, and its apps are as of when it slept", async () => {
    showPage({ computer: ASLEEP });
    expect(
      await screen.findByText("Tasks and messages wait 10 minutes"),
    ).toBeDefined();
    expect(
      within(row("Asleep")).getByText("Since Dec 12 · On battery"),
    ).toBeDefined();
    expect(screen.getByText("As of Dec 12")).toBeDefined();
    expect(screen.queryByText("Takes tasks and messages")).toBeNull();
  });

  it("says to update an older Instrument that takes no work, in place of what it takes", async () => {
    showPage({ computer: OLDER });
    expect(
      await screen.findByText(
        "Update Instrument on Laptop to send it tasks and messages.",
      ),
    ).toBeDefined();
    expect(screen.queryByText("Takes tasks and messages")).toBeNull();
  });
});
