import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const published: unknown[] = [];

vi.mock("electron", () => ({
  webContents: { fromId: () => ({ once: vi.fn() }) },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: (name: string, event: unknown) => {
      published.push([name, event]);
    },
  },
}));

const { keptScreens, noteKeptScreens } = await import("./kept-screens");

beforeEach(() => {
  vi.useFakeTimers();
  published.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("kept screens", () => {
  it("times each screen from when main first heard it out of sight, one entry per tab across windows", () => {
    noteKeptScreens(1, [{ id: "files", playing: false }]);
    vi.advanceTimersByTime(60_000);
    noteKeptScreens(1, [
      { id: "files", playing: false },
      { id: "film", playing: true },
    ]);
    noteKeptScreens(2, [{ id: "files", playing: false }]);
    vi.advanceTimersByTime(30_000);
    expect(keptScreens.outOfSight()).toEqual([
      { facts: { hiddenForMs: 30_000, playing: false }, id: "files" },
      { facts: { hiddenForMs: 30_000, playing: true }, id: "film" },
    ]);

    // Shown in the second window and out of sight again: timed afresh there.
    noteKeptScreens(2, []);
    noteKeptScreens(2, [{ id: "files", playing: false }]);
    noteKeptScreens(1, [{ id: "files", playing: false }]);
    vi.advanceTimersByTime(1000);
    expect(keptScreens.outOfSight()).toEqual([
      { facts: { hiddenForMs: 1000, playing: false }, id: "files" },
    ]);
  });

  it("asks every window keeping a screen to let it go", () => {
    noteKeptScreens(1, [{ id: "notes", playing: false }]);
    noteKeptScreens(2, [{ id: "notes", playing: false }]);
    noteKeptScreens(3, [{ id: "other", playing: false }]);
    keptScreens.putAway("notes");
    expect(published).toEqual([
      ["window.put-away-screen", { id: "notes", webContentsId: 1 }],
      ["window.put-away-screen", { id: "notes", webContentsId: 2 }],
    ]);
    expect(keptScreens.outOfSight().map(({ id }) => id)).toEqual(["other"]);
  });
});
