import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, type Memory } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MemorySection } from "./memory-section";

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

/** Every route a query answered with the memories below, and nothing else. */
vi.mock("@/client/rpc/client", () => {
  const route = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get: (_target, name: string) => {
        const key = path.join(".");
        switch (name) {
          case "mutationOptions":
            return (options: object = {}) => ({
              ...options,
              mutationFn: async () => null,
            });
          case "experimental_liveOptions":
          case "queryOptions":
            return () => ({
              queryFn: () =>
                key === "workspace.memory.live.list"
                  ? {
                      dir: "/m",
                      memories: [
                        memory("a", 1, IMPORT),
                        memory("b", 2, IMPORT),
                        memory("c", 3),
                        memory("d", 4),
                      ],
                    }
                  : null,
              queryKey: [key],
            });
          default:
            return route([...path, name]);
        }
      },
    });
  return { rpcClient: route([]) };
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
});
