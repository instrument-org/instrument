import { rpcClient } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ActivityPage } from "./activity-page";

const { calls, data, reads } = vi.hoisted(() => ({
  calls: new Map<string, (input: unknown) => unknown>(),
  data: new Map<string, unknown>(),
  reads: new Map<string, (input: unknown) => unknown>(),
}));

/**
 * Every route as a query whose data is what `reads`' entry for it answers
 * its input with, or `data`'s entry, and as a call or a mutation answered by
 * `calls`' entry, so the section reads and asks what each test sets.
 */
const { pressPlace } = vi.hoisted(() => ({ pressPlace: vi.fn() }));
vi.mock("@/client/components/window/drag/press-bookmark", () => ({
  pressPlace,
}));

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => calls.get(route)?.(input) ?? null,
      mutate: (route, input) => calls.get(route)?.(input) ?? null,
      query: (route, input) =>
        reads.get(route)?.(input) ?? data.get(route) ?? null,
    },
  ),
}));

// Noon today, held for every test, so a row a few minutes old reads as
// today even when the suite runs just after midnight.
const NOW = new Date().setHours(12, 0, 0, 0);
const minutesAgo = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString();

afterEach(() => {
  vi.useRealTimers();
});

// jsdom lays nothing out, so the list's scrollport is given a height to
// draw its rows into.
for (const side of ["offsetHeight", "offsetWidth"] as const) {
  Object.defineProperty(HTMLElement.prototype, side, {
    configurable: true,
    get: () => 800,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  calls.clear();
  data.clear();
  reads.clear();
  data.set("preferences.live.get", { keepHistory: true });
  data.set("workspace.models.live.list", { models: [] });
  calls.set("actions.list", () => ({
    actions: [
      {
        at: minutesAgo(1),
        kind: "page",
        title: "Where's My Refund?",
        url: "https://www.irs.gov/refunds",
      },
      { at: minutesAgo(2), kind: "edit", path: "/Users/sam/Taxes/notes.md" },
      { at: minutesAgo(3), kind: "setting", name: "Zoom", value: "110%" },
    ],
    next: null,
    until: NOW,
  }));
  calls.set("workspace.activity.list", () => []);
  calls.set("providerConfig.metadata.list", () => []);
});

function page(props: Partial<Parameters<typeof ActivityPage>[0]> = {}) {
  const onSearch = vi.fn();
  const { queryClient } = renderWithProviders(
    <ActivityPage onSearch={onSearch} q="" show={undefined} {...props} />,
  );
  return { onSearch, queryClient };
}

const ReadInput = z.object({
  cursor: z.number().optional(),
  limit: z.number(),
  since: z.number().optional(),
  until: z.number().optional(),
});

/**
 * The action log as `log`, a setting changed at each of its times, read the
 * way the route reads it: the history up to `until`, and the live read's
 * newest `limit` after `since`. Returns each history read's `until`.
 */
function serveActions(log: { n: number; time: number }[]) {
  const untils: number[] = [];
  const read = (input: unknown) => {
    const {
      cursor = 0,
      limit,
      since = 0,
      until = Date.now(),
    } = ReadInput.parse(input);
    const found = log
      .filter(({ time }) => time >= since && time <= until)
      .toSorted((a, b) => b.time - a.time);
    return {
      actions: found.slice(cursor, cursor + limit).map(({ n, time }) => ({
        at: new Date(time).toISOString(),
        kind: "setting",
        name: `Setting ${n}`,
        value: "On",
      })),
      next: found.length > cursor + limit ? cursor + limit : null,
      until,
    };
  };
  calls.set("actions.list", (input) => {
    const listed = read(input);
    if (!untils.includes(listed.until)) {
      untils.push(listed.until);
    }
    return listed;
  });
  reads.set("actions.list", read);
  return untils;
}

const settingsListed = () =>
  screen.getAllByText(/^Setting \d+$/).map((row) => row.textContent);

describe("ActivityPage", () => {
  it("lists each thing on one line under its day, and narrows to the filter in the address", async () => {
    page();
    expect(await screen.findByText("Where's My Refund?")).toBeTruthy();
    expect(screen.getByText("irs.gov")).toBeTruthy();
    expect(screen.getByText("notes.md")).toBeTruthy();
    expect(screen.getByText("Edited")).toBeTruthy();
    expect(screen.getByText(/^Today · /)).toBeTruthy();
  });

  it("shows only the rows a filter or a search leaves", async () => {
    page({ show: "changes" });
    expect(await screen.findByText("notes.md")).toBeTruthy();
    expect(screen.queryByText("Where's My Refund?")).toBeNull();
  });

  it("asks for a filter by changing the address", async () => {
    const { onSearch } = page();
    await screen.findByText("notes.md");
    fireEvent.click(screen.getByRole("button", { name: "Websites" }));
    expect(onSearch).toHaveBeenCalledWith({ show: "pages" });
  });

  it("shows a row's details over the list, and removes it from there", async () => {
    const remove = vi.fn(() => ({ requestsKept: 0 }));
    calls.set("activity.remove", remove);
    page();
    fireEvent.click(await screen.findByText("notes.md"));
    const details = await screen.findByRole("complementary", {
      name: "Details",
    });
    expect(details.textContent).toMatch(/Edited.*Today at /);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove from History" }),
    );
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith({
        actions: [
          {
            at: minutesAgo(2),
            kind: "edit",
            path: "/Users/sam/Taxes/notes.md",
          },
        ],
        requests: [],
      });
    });
  });

  it("details a renamed folder as a folder", async () => {
    const renamed = {
      at: minutesAgo(1),
      from: "/Users/sam/Taxes",
      kind: "rename",
      to: "/Users/sam/Old taxes",
    };
    calls.set("actions.list", () => ({
      actions: [
        { ...renamed, isFolder: true },
        { ...renamed, to: "/Users/sam/notes" },
      ],
      next: null,
      until: NOW,
    }));
    page();
    const foldersIn = async (title: string) => {
      fireEvent.click(await screen.findByText(title));
      const details = await screen.findByLabelText("Details");
      await within(details).findByText("Can’t be found");
      return details.querySelectorAll('img[src^="data:image/svg"]').length;
    };
    expect(await foldersIn("Old taxes")).toBe(1);
    expect(await foldersIn("notes")).toBe(0);
  });

  it("asks before removing the rows ticked, then removes them together", async () => {
    const remove = vi.fn(() => ({ requestsKept: 0 }));
    calls.set("activity.remove", remove);
    page();
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select notes.md" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Zoom" }));
    expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove from History" }),
    );
    const question = await screen.findByRole("alertdialog");
    expect(question.querySelector("h2")?.textContent).toMatchInlineSnapshot(
      `"Remove 2 items from History?"`,
    );
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith({
        actions: [
          {
            at: minutesAgo(2),
            kind: "edit",
            path: "/Users/sam/Taxes/notes.md",
          },
          { at: minutesAgo(3), kind: "setting", name: "Zoom", value: "110%" },
        ],
        requests: [],
      });
    });
  });

  it("ticks the run between two boxes on a Shift-click, and every row shown on ⌘A", async () => {
    page();
    const box = (name: string) =>
      screen.getByRole("checkbox", { name: `Select ${name}` });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select Zoom" }),
    );
    fireEvent.click(box("Where's My Refund?"), { shiftKey: true });
    expect(screen.getByText("3 selected")).toBeTruthy();
    expect(box("notes.md").getAttribute("aria-checked")).toBe("true");

    // Shift-clearing one clears the run back to the box clicked last.
    fireEvent.click(box("notes.md"), { shiftKey: true });
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect(box("Zoom").getAttribute("aria-checked")).toBe("true");

    fireEvent.keyDown(box("Zoom"), { key: "a", metaKey: true });
    expect(screen.getByText("3 selected")).toBeTruthy();
  });

  it("leaves ⌘A to the search field it is typed in", async () => {
    page();
    await screen.findByText("notes.md");
    fireEvent.keyDown(screen.getByPlaceholderText("Search history"), {
      key: "a",
      metaKey: true,
    });
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it("says which filter has nothing yet", async () => {
    page({ show: "ai" });
    expect(await screen.findByText("No AI usage yet")).toBeTruthy();
  });

  it("keeps the details up through a double click, which opens the row", async () => {
    page();
    const row = await screen.findByText("notes.md");
    fireEvent.click(row, { detail: 1 });
    await screen.findByRole("complementary", { name: "Details" });
    fireEvent.click(screen.getAllByText("notes.md")[0] ?? row, { detail: 2 });
    expect(screen.getByRole("complementary", { name: "Details" })).toBeTruthy();
  });

  it("says the history is off", async () => {
    data.set("preferences.live.get", { keepHistory: false });
    page();
    expect(await screen.findByText("History is turned off.")).toBeTruthy();
  });

  it("drags a row as what it names, a folder as its place, and the rest not at all", async () => {
    calls.set("actions.list", () => ({
      actions: [
        {
          at: minutesAgo(1),
          kind: "page",
          title: "Where's My Refund?",
          url: "https://www.irs.gov/refunds",
        },
        { at: minutesAgo(2), kind: "folder", path: "/Users/sam/Taxes" },
        {
          at: minutesAgo(3),
          kind: "trash",
          paths: ["/Users/sam/old draft.docx"],
        },
      ],
      next: null,
      until: NOW,
    }));
    page();
    const rowOf = (text: string) =>
      screen.getByText(text).closest("[role=option]");
    await screen.findByText("Where's My Refund?");
    expect(rowOf("Where's My Refund?")?.getAttribute("draggable")).toBe("true");
    expect(rowOf("Taxes")?.hasAttribute("draggable")).toBe(false);
    expect(rowOf("old draft.docx")?.hasAttribute("draggable")).toBe(false);

    fireEvent.pointerDown(rowOf("Taxes")!, { button: 0, isPrimary: true });
    expect(pressPlace).toHaveBeenCalledWith(expect.anything(), {
      name: "Taxes",
      path: "/Users/sam/Taxes",
    });
    pressPlace.mockClear();
    fireEvent.pointerDown(rowOf("old draft.docx")!, {
      button: 0,
      isPrimary: true,
    });
    expect(pressPlace).not.toHaveBeenCalled();
  });
});

describe("ActivityPage left open", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the history again up to a live read that came back full, each row listed once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const opened = new Date(2026, 10, 5, 12, 0).getTime();
    vi.setSystemTime(opened);
    const log = [{ n: 1050, time: opened - 60_000 }];
    const untils = serveActions(log);
    // The search leaves four of the rows, so each is drawn: the newest, two
    // more made since the page opened (150 among the newest 200 of those, 50
    // past them), and the one from before.
    const { queryClient } = page({ q: "Setting 50" });
    await screen.findByText("Setting 1050");
    expect(untils).toEqual([opened]);

    for (let n = 1; n <= 250; n += 1) {
      log.push({ n, time: opened + n });
    }
    vi.setSystemTime(opened + 1000);
    await queryClient.refetchQueries({
      queryKey: rpcClient.actions.list.key(),
    });

    await waitFor(() => {
      expect(settingsListed()).toEqual([
        "Setting 250",
        "Setting 150",
        "Setting 50",
        "Setting 1050",
      ]);
    });
    expect(untils).toEqual([opened, opened + 1000]);
  });

  it("names the days by the day it is after midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const opened = new Date(2026, 10, 5, 23, 59).getTime();
    vi.setSystemTime(opened);
    const log = [{ n: 1, time: opened - 60_000 }];
    serveActions(log);
    const { queryClient } = page();
    await screen.findByText("Setting 1");
    expect(screen.getAllByText(/^Today · /)).toHaveLength(1);

    log.push({ n: 2, time: opened + 90_000 });
    vi.setSystemTime(opened + 120_000);
    await queryClient.refetchQueries({
      queryKey: rpcClient.actions.list.key(),
    });

    await screen.findByText("Setting 2");
    await waitFor(() => {
      expect(screen.getAllByText(/^Today · /)).toHaveLength(1);
    });
    expect(screen.getAllByText(/^Yesterday · /)).toHaveLength(1);
  });
});
