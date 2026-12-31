import { renderWithProviders } from "@/tests/render";
import { workspaceDevice } from "@/tests/workspace-device";
import { ChatIdSchema, type Schedule } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { Temporal } from "temporal-polyfill";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatChangesNote } from "./chat-changes-note";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const { chats, computers, undoChanges } = vi.hoisted(() => ({
  chats: [] as Record<string, unknown>[],
  computers: [] as unknown[],
  undoChanges: vi.fn(),
}));

vi.mock("./window/chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () => chats,
    queryKey: ["chat-list"],
  }),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: { undoChanges: { call: undoChanges } },
      devices: {
        live: {
          experimental_liveOptions: () => ({
            queryFn: () => computers,
            queryKey: ["computers"],
          }),
        },
      },
      projects: {
        list: {
          queryOptions: () => ({
            queryFn: () => [
              { color: "#9b8af0", id: "prj_travel", name: "Travel" },
            ],
            queryKey: ["projects"],
          }),
        },
      },
    },
  }),
}));

const chat = (name: string) => ChatIdSchema.parse(name);

beforeEach(() => {
  chats.length = 0;
  computers.length = 0;
  undoChanges.mockReset();
});

describe("ChatChangesNote", () => {
  it("names what was done and lists each chat with its changes", async () => {
    chats.push(
      {
        archived: false,
        id: "a",
        project: "prj_travel",
        starred: false,
        title: "Douro Valley day trip",
      },
      {
        archived: true,
        id: "b",
        starred: false,
        title: "Weeknight grocery list",
      },
    );
    renderWithProviders(
      <ChatChangesNote
        changes={[
          {
            after: "Douro Valley day trip",
            before: "Porto trip",
            chat: chat("a"),
            field: "title",
          },
          {
            after: "prj_travel",
            before: null,
            chat: chat("a"),
            field: "project",
          },
          { after: true, before: false, chat: chat("b"), field: "archived" },
        ]}
      />,
    );

    expect(await screen.findByText("Organized 2 chats")).toBeDefined();
    expect(screen.getByText("Douro Valley day trip")).toBeDefined();
    expect(screen.getByText("Renamed from “Porto trip”")).toBeDefined();
    expect(await screen.findByText("Travel")).toBeDefined();
    expect(screen.getByText("Archived")).toBeDefined();
  });

  it("says which computer a schedule was set on or moved to", async () => {
    const here = workspaceDevice({ device: "dev_MACB00K1", thisDevice: true });
    const imac = workspaceDevice({
      device: "dev_1MAC1MAC",
      name: "Nora’s iMac",
    });
    computers.push(here, imac);
    const schedule = {
      instructions: "Check the price of flour.",
      name: "Flour prices",
      paused: false,
      rule: { start: "2026-12-07T08:00:00", timeZone: "UTC" },
      runsOn: here.device,
    };
    chats.push(
      { archived: false, id: "a", schedule, starred: false, title: "New one" },
      { archived: false, id: "b", schedule, starred: false, title: "Moved" },
    );
    renderWithProviders(
      <ChatChangesNote
        changes={[
          {
            after: true,
            before: false,
            chat: chat("a"),
            field: "created",
            runsOn: imac.device,
            schedule: "Flour prices",
            title: "New one",
          },
          {
            after: { ...schedule, runsOn: imac.device },
            before: schedule,
            chat: chat("b"),
            field: "schedule",
          },
        ]}
      />,
    );

    expect(
      await screen.findByText("Scheduled “Flour prices” on Nora’s iMac"),
    ).toBeDefined();
    expect(screen.getByText("Moved its schedule to Nora’s iMac")).toBeDefined();
  });

  it("shows five chats and the rest behind Show more", async () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    chats.push(
      ...names.map((id) => ({
        archived: true,
        id,
        starred: false,
        title: `Chat ${id}`,
      })),
    );
    renderWithProviders(
      <ChatChangesNote
        changes={names.map((id) => ({
          after: true,
          before: false,
          chat: chat(id),
          field: "archived" as const,
        }))}
      />,
    );

    expect(await screen.findByText("Archived 7 chats")).toBeDefined();
    expect(screen.queryByText("Chat f")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(screen.getByText("Chat g")).toBeDefined();
  });

  it("says Undone in place of Undo once the changes are put back", async () => {
    chats.push({ archived: true, id: "a", starred: false, title: "Espresso" });
    undoChanges.mockResolvedValue({ skipped: 0, undone: 1 });
    renderWithProviders(
      <ChatChangesNote
        changes={[
          { after: true, before: false, chat: chat("a"), field: "archived" },
        ]}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Undone")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says Undone for a card undone on another device or before a reload", async () => {
    chats.push({ archived: false, id: "a", starred: false, title: "Espresso" });
    renderWithProviders(
      <ChatChangesNote
        changes={[
          { after: true, before: false, chat: chat("a"), field: "archived" },
        ]}
        undone
      />,
    );

    expect(await screen.findByText("Undone")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("a schedule the turn set", () => {
  const daily: Schedule = {
    instructions: "Check the flour price. Write one line.",
    name: "Flour prices",
    paused: false,
    rule: {
      recurrenceRules: [{ frequency: "daily" }],
      start: "2026-12-07T08:00:00",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    runsOn: "dev_00000001" as Schedule["runsOn"],
  };
  const card = () => document.querySelector("[data-slot=chat-changes]");
  const show = (after: Schedule, before: null | Schedule, undone = false) => {
    chats.push({ id: "a", schedule: after, title: "Baking" });
    renderWithProviders(
      <ChatChangesNote
        changes={[{ after, before, chat: chat("a"), field: "schedule" }]}
        undone={undone}
      />,
    );
  };

  it("says when a new one runs and what each run does, with Undo", async () => {
    show(daily, null);
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined();
    expect(card()?.textContent).toContain("Scheduled “Flour prices”");
    expect(card()?.textContent).toContain("Every day at 8:00 AM");
    expect(
      screen.getByText("Check the flour price. Write one line."),
    ).toBeDefined();
  });

  it("crosses out the old times and leaves out instructions that stayed", () => {
    show(
      { ...daily, rule: { ...daily.rule, start: "2026-12-07T07:00:00" } },
      daily,
    );
    expect(card()?.textContent).toContain("Changed when “Flour prices” runs");
    expect(card()?.querySelector("del")?.textContent).toBe(
      "Every day at 8:00 AM",
    );
    expect(card()?.querySelector("ins")?.textContent).toBe(
      "Every day at 7:00 AM",
    );
    expect(screen.queryByText(/Check the flour price/)).toBeNull();
  });

  it("shows only the sentences that changed, and all of them on a press", () => {
    show(
      { ...daily, instructions: "Check the flour price. Write two lines." },
      daily,
    );
    expect(card()?.textContent).toContain("Changed what “Flour prices” does");
    expect(card()?.querySelector("del")?.textContent).toBe("Write one line.");
    expect(card()?.querySelector("ins")?.textContent).toBe("Write two lines.");
    expect(card()?.textContent).not.toContain("Check the flour price.");
    fireEvent.click(
      screen.getByRole("button", { name: "Show all instructions" }),
    );
    expect(
      screen.getByText("Check the flour price. Write two lines."),
    ).toBeDefined();
  });

  it.each([
    [
      "a new one",
      daily,
      null,
      "Scheduled “Flour prices” on Nora’s iMacEvery day at 8:00 AM",
    ],
    [
      "one only moved",
      daily,
      { ...daily, runsOn: "dev_MACB00K1" as Schedule["runsOn"] },
      "Moved “Flour prices” to Nora’s iMacEvery day at 8:00 AM",
    ],
    [
      "one changed",
      daily,
      { ...daily, instructions: "Check the flour price." },
      "Changed what “Flour prices” doesEvery day at 8:00 AM on Nora’s iMac",
    ],
  ])(
    "names the computer of %s where there are several",
    async (_, after, before, words) => {
      computers.push(
        workspaceDevice({ device: "dev_MACB00K1", thisDevice: true }),
        workspaceDevice({ device: daily.runsOn, name: "Nora’s iMac" }),
      );
      show(after, before);
      await screen.findByText(/Nora’s iMac/);
      expect(card()?.textContent).toContain(words);
    },
  );

  it("leaves the instructions out once undone", () => {
    show(daily, null, true);
    expect(card()?.textContent).toContain("Undone");
    expect(card()?.textContent).not.toContain("Check the flour price.");
  });

  it("gives each of several chats its times and instructions", () => {
    renderWithProviders(
      <ChatChangesNote
        changes={["flour", "rye"].map((name) => ({
          after: true as const,
          before: false as const,
          chat: chat(name),
          field: "created" as const,
          schedule: name,
          title: name,
          wholeSchedule: { ...daily, instructions: `Check ${name}.`, name },
        }))}
      />,
    );
    expect(screen.getByText("Scheduled 2 chats")).toBeDefined();
    expect(screen.getAllByText(/Every day at 8:00 AM/)).toHaveLength(2);
    expect(screen.getByText("Check rye.")).toBeDefined();
  });

  it("says only that it was paused where that is all that changed", () => {
    show({ ...daily, paused: true }, daily);
    expect(screen.getByText("Paused its schedule")).toBeDefined();
    expect(card()?.textContent).not.toContain("Check the flour price.");
  });
});
