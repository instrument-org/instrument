import { TabIdSchema } from "@/shared/tabs";
import { describe, expect, it } from "vitest";

import { mergedClosed, newestFirst, noteClosedTold } from "./closed-list";

const entry = (id: string, closedAt?: number) => ({
  id: TabIdSchema.parse(id),
  pathname: "/group/a",
  ...(closedAt === undefined ? {} : { closedAt }),
});
const tabs = (...closed: ReturnType<typeof entry>[]) => ({
  recentlyClosed: closed,
  selectedId: null,
  tabs: [],
});
const idsOf = (value: unknown) =>
  // The merged value is the window's tabs, which the test wrote.
  (value as ReturnType<typeof tabs>).recentlyClosed.map((each) => each.id);

describe("the closed list main keeps", () => {
  it("keeps a close main told a window of through every write made before the window took it in", () => {
    // Main puts an agent's close on the list and tells the window.
    noteClosedTold("w1", ["agent"]);
    let stored: unknown = tabs(entry("agent", 3), entry("a", 1));
    // A write the window sent before it took that in, and another after
    // it closed something of its own, still before.
    for (const written of [
      { ...tabs(entry("a", 1)), later: true },
      tabs(entry("b", 2), entry("a", 1)),
    ]) {
      const merged = mergedClosed("w1", stored, written);
      expect(merged.isWindowBehind).toBe(true);
      expect(idsOf(merged.value)).toContain("agent");
      stored = merged.value;
    }
    expect(idsOf(stored)).toEqual(["agent", "b", "a"]);
    // What a later build added to the window's tabs stays.
    expect(
      mergedClosed("w1", stored, { ...tabs(entry("a", 1)), later: true }).value,
    ).toMatchObject({ later: true });
  });

  it("lets the window take a close off once a write of its own had it", () => {
    noteClosedTold("w2", ["agent"]);
    const stored = tabs(entry("agent", 3), entry("a", 1));
    // The window's write as it takes main's in.
    expect(mergedClosed("w2", stored, stored).isWindowBehind).toBe(false);
    // Reopened since: off the list for good.
    const written = tabs(entry("a", 1));
    expect(mergedClosed("w2", stored, written)).toEqual({
      isWindowBehind: false,
      value: written,
    });
  });

  it("takes a window's write as it is when main told it nothing", () => {
    const written = tabs(entry("a", 1));
    expect(mergedClosed("w3", tabs(entry("x", 5)), written)).toEqual({
      isWindowBehind: false,
      value: written,
    });
  });

  it("takes a write that is not the window's tabs as it is", () => {
    noteClosedTold("w4", ["a"]);
    expect(mergedClosed("w4", tabs(entry("a", 1)), "other")).toEqual({
      isWindowBehind: false,
      value: "other",
    });
  });

  it("orders newest first, one never timed last, in the order given otherwise", () => {
    expect(
      newestFirst([
        entry("old"),
        entry("x", 1),
        entry("y", 5),
        entry("z", 1),
      ]).map((each) => each.id),
    ).toEqual(["y", "x", "z", "old"]);
  });
});
