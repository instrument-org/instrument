import { TabIdSchema } from "@/shared/tabs";
import { describe, expect, it } from "vitest";

import { mergedClosed, newestFirst, noteClosedHeard } from "./closed-list";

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
  it("keeps a close main put on that the window had not heard of", () => {
    noteClosedHeard("w1", tabs(entry("a", 1)));
    const merged = mergedClosed("w1", tabs(entry("agent", 3), entry("a", 1)), {
      ...tabs(entry("b", 2), entry("a", 1)),
      later: true,
    });
    expect(merged.isWindowBehind).toBe(true);
    expect(idsOf(merged.value)).toEqual(["agent", "b", "a"]);
    // What a later build added to the window's tabs stays.
    expect(merged.value).toMatchObject({ later: true });
  });

  it("lets the window take off what it had heard of", () => {
    noteClosedHeard("w2", tabs(entry("agent", 3), entry("a", 1)));
    const written = tabs(entry("a", 1));
    expect(
      mergedClosed("w2", tabs(entry("agent", 3), entry("a", 1)), written),
    ).toEqual({ isWindowBehind: false, value: written });
  });

  it("takes a write that is not the window's tabs as it is", () => {
    expect(mergedClosed("w3", tabs(entry("a", 1)), "other")).toEqual({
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
