import { TabIdSchema } from "@/shared/tabs";
import { describe, expect, it } from "vitest";

import {
  appTabCommand,
  applyAppTabCommand,
} from "@/client/components/window/app-tab-ops";
import { newestFirst } from "@/client/components/window/closed-entry";

import { closedListOf } from "./closed-list";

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

describe("a change to a window's closed list", () => {
  it("adds its closes in place of any with the same id and takes off the ones forgotten, newest first", () => {
    const model = tabs(entry("b", 4), entry("same", 2), entry("gone", 1));
    expect(
      applyAppTabCommand(
        model,
        appTabCommand("closedChanged", {
          added: [entry("new", 5), entry("same", 3)],
          forgotten: ["gone"],
        }),
      ),
    ).toEqual(tabs(entry("new", 5), entry("b", 4), entry("same", 3)));
  });

  it("leaves the tabs as they are for a change of nothing", () => {
    const model = tabs(entry("a", 1));
    expect(
      applyAppTabCommand(
        model,
        appTabCommand("closedChanged", { added: [], forgotten: [] }),
      ),
    ).toBe(model);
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

describe("the closed list as main reads it", () => {
  it("reads a window's tabs or a list alone, leaving out what is not an entry", () => {
    expect(
      closedListOf({ ...tabs(entry("a", 1)), later: true })?.map(
        (each) => each.id,
      ),
    ).toEqual(["a"]);
    expect(
      closedListOf([entry("b"), { id: 3 }])?.map((each) => each.id),
    ).toEqual(["b"]);
    expect(closedListOf("other")).toBeUndefined();
  });
});
