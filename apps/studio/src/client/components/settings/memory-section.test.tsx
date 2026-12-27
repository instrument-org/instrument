import { rightClickMenuAtom } from "@/client/components/window/right-click-menu";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, type Memory } from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletedMemoriesLine, MemorySection } from "./memory-section";

const { forgets, list, toastWithUndo } = vi.hoisted(() => ({
  /** The memories the workspace finds to delete. */
  forgets: vi.fn<() => string[]>(),
  list: vi.fn(),
  toastWithUndo: vi.fn(),
}));

vi.mock("@/client/components/window/undo-offers", () => ({ toastWithUndo }));

const NOON = new Date(2026, 9, 7, 12).getTime();
const IMPORT = ChatIdSchema.parse("import");

const memory = (name: string, minutes: number, chat?: Memory["chat"]) =>
  ({
    at: NOON - minutes * 60_000,
    chat,
    name,
    path: `/m/${name}.md`,
    text: `Memory ${name}`,
  }) satisfies Memory;

/** The list of memories answered with `list`, and nothing else. */
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route) =>
        route === "workspace.memory.forget"
          ? { forgotten: forgets(), putBack: null }
          : null,
      query: (route) =>
        route === "workspace.memory.live.list" ? list() : null,
    },
  ),
}));

beforeEach(() => {
  list.mockReturnValue({
    dir: "/m",
    memories: [
      memory("a", 1, IMPORT),
      memory("b", 2, IMPORT),
      memory("c", 3),
      memory("d", 4),
    ],
    notAtHand: ["e"],
    unreadable: ["f"],
  });
});

const boxes = () =>
  screen
    .getAllByRole("checkbox", { name: "Select this memory" })
    .map((box) => box.getAttribute("aria-checked") === "true");

describe("Memories", () => {
  it("picks the run between two boxes on a Shift-click, across groups, and every one shown on ⌘A", async () => {
    renderWithProviders(<MemorySection />);
    await screen.findByText("Memory a");
    const [a, b, c, d] = screen.getAllByRole("checkbox", {
      name: "Select this memory",
    });
    fireEvent.click(b!);
    fireEvent.click(d!, { shiftKey: true });
    expect(boxes()).toEqual([false, true, true, true]);
    expect(screen.getByText("3 selected")).toBeTruthy();

    // Shift-clearing one clears the run back to the box clicked last.
    fireEvent.click(c!, { shiftKey: true });
    expect(boxes()).toEqual([false, true, false, false]);

    fireEvent.keyDown(a!, { key: "a", metaKey: true });
    expect(boxes()).toEqual([true, true, true, true]);
  });

  it("ticks on ⌘A only the memories a search leaves, and leaves ⌘A in the field to it", async () => {
    renderWithProviders(<MemorySection />);
    await screen.findByText("Memory a");
    const search = screen.getByPlaceholderText("Search memories");
    fireEvent.change(search, { target: { value: "Memory c" } });
    fireEvent.keyDown(search, { key: "a", metaKey: true });
    expect(screen.queryByText(/selected$/)).toBeNull();

    const [shown] = screen.getAllByRole("checkbox", {
      name: "Select this memory",
    });
    fireEvent.keyDown(shown!, { key: "a", metaKey: true });
    expect(screen.getByText("1 selected")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(boxes()).toEqual([false, false, true, false]);
  });

  it("raises a memory's menu on a right-click of its ⋯", async () => {
    const { store } = renderWithProviders(<MemorySection />);
    await screen.findByText("Memory a");

    fireEvent.contextMenu(screen.getByRole("button", { name: "More for A" }));

    await waitFor(() => {
      expect(store.get(rightClickMenuAtom)).not.toBeNull();
    });
  });

  it("lists a memory whose file is still downloading by its name", async () => {
    renderWithProviders(<MemorySection />);
    const name = await screen.findByText("e");
    expect(name.nextElementSibling?.textContent).toBe("Downloading…");
  });

  it("lists a memory whose file can't be read by its name, and never as downloading", async () => {
    renderWithProviders(<MemorySection />);
    const name = await screen.findByText("f");
    expect(name.nextElementSibling?.textContent).toBe("Couldn’t read the file");
  });

  it("says the memories couldn't be loaded, and loads them on Try again", async () => {
    list.mockImplementationOnce(() => {
      throw new Error("ENOENT");
    });
    renderWithProviders(<MemorySection />);
    await screen.findByText("Couldn’t load your memories");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("Memory a");
    expect(screen.queryByText("Couldn’t load your memories")).toBeNull();
  });

  it("deletes the picked memories without asking, and says which went", async () => {
    // One of the two picked was deleted on another computer meanwhile.
    forgets.mockReturnValue(["a"]);
    renderWithProviders(<MemorySection />);
    await screen.findByText("Memory a");
    const [a, b] = screen.getAllByRole("checkbox", {
      name: "Select this memory",
    });
    fireEvent.click(a!);
    fireEvent.click(b!);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => {
      expect(toastWithUndo).toHaveBeenCalledWith("Deleted “a”", null);
    });
  });

  it("deletes only the picks a search leaves shown", async () => {
    forgets.mockReturnValue(["a"]);
    renderWithProviders(<MemorySection />);
    await screen.findByText("Memory a");
    const [a, b] = screen.getAllByRole("checkbox", {
      name: "Select this memory",
    });
    fireEvent.click(a!);
    fireEvent.click(b!);
    fireEvent.change(screen.getByPlaceholderText("Search memories"), {
      target: { value: "Memory a" },
    });
    expect(screen.getByText("1 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(toastWithUndo).toHaveBeenCalledWith("Deleted “a”", null);
    });
  });

  it("names one deleted memory and counts several", () => {
    expect([
      deletedMemoriesLine(["favorite-color"]),
      deletedMemoriesLine(["a", "b", "c"]),
    ]).toMatchInlineSnapshot(`
      [
        "Deleted “favorite-color”",
        "Deleted 3 memories",
      ]
    `);
  });
});
