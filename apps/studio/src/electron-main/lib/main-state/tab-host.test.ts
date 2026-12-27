import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  kept: new Set<(file: string) => void>(),
  pages: [] as string[],
  reads: 0,
}));

vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  onKeptStateSet: (listener: (file: string) => void) => {
    state.kept.add(listener);
    return () => state.kept.delete(listener);
  },
}));
vi.mock("@/electron-main/stores/workspace/tabless-pages", () => ({
  tablessPages: {
    list: () => {
      state.reads += 1;
      return state.pages;
    },
  },
}));

const { tabHostState } = await import("./tab-host");

function keptSet(file: string) {
  for (const listener of state.kept) {
    listener(file);
  }
}

describe("main's state of the pages agents opened with no tab", () => {
  beforeEach(() => {
    state.pages = [];
    state.reads = 0;
  });

  it("is pushed once for the changes made in one go, and only when it reads otherwise", async () => {
    const pushed: unknown[] = [];
    const stop = tabHostState.changes((changed) => pushed.push(changed));

    state.pages = ["page-1"];
    keptSet("groups");
    state.pages = ["page-1", "page-2"];
    keptSet("groups");
    await Promise.resolve();
    keptSet("groups");
    await Promise.resolve();

    expect(pushed).toEqual([{ tabs: { tabless: ["page-1", "page-2"] } }]);
    stop();
  });

  it("is told against what was last read whole, so a run sent it mid-change hears the change undone", async () => {
    const pushed: unknown[] = [];
    const stop = tabHostState.changes((changed) => pushed.push(changed));

    state.pages = ["page-1"];
    keptSet("groups");
    const sentWhole = tabHostState.full();
    state.pages = [];
    keptSet("groups");
    await Promise.resolve();

    expect(sentWhole).toEqual({ tabs: { tabless: ["page-1"] } });
    expect(pushed).toEqual([{ tabs: { tabless: [] } }]);
    stop();
  });

  it("is read again on a change to the kept tab groups, and to nothing else kept", async () => {
    const stop = tabHostState.changes(() => undefined);
    const readAfter = async (file: string) => {
      const before = state.reads;
      keptSet(file);
      await Promise.resolve();
      return state.reads - before;
    };

    expect(await readAfter("groups")).toBe(1);
    expect(await readAfter("window")).toBe(0);
    stop();
  });

  it("is not pushed once stopped, even for a change made before", async () => {
    const pushed: unknown[] = [];
    const stop = tabHostState.changes((changed) => pushed.push(changed));

    state.pages = ["page-1"];
    keptSet("groups");
    stop();
    await Promise.resolve();

    expect(pushed).toEqual([]);
    expect(state.kept.size).toBe(0);
  });
});
