import { type WindowTab } from "@/client/atoms/window";
import { emptyTabsModel } from "@/client/lib/tabs-model";
import { TabIdSchema } from "@/shared/tabs";
import { describe, expect, it } from "vitest";

import {
  keptOf,
  reopeningOf,
  sidebarPlaceOf,
  withGroupClosed,
  withTabClosed,
} from "./closed-tabs";
import { listedWith, listedWithout } from "./tab-group-list-ops";
import {
  closeTab,
  groupLayoutOf,
  reopenSide,
  restoreGroup,
  reopenTab,
  type WindowTabs,
} from "./tab-model";
import { newChatHref } from "./window-href";

const G = "group";
const page = (id: string, side?: 1): WindowTab => ({
  group: G,
  id,
  kind: "page",
  openedAt: 0,
  url: `https://${id}.test/`,
  ...(side === undefined ? {} : { side }),
});

/** Each side's tabs, the one up starred. */
const shape = (state: WindowTabs) =>
  groupLayoutOf(state, G).sides.map((side) =>
    side.tabs
      .map((tab) => (tab.id === side.up ? `*${tab.id}` : tab.id))
      .join(" "),
  );

function closeThenReopen(state: WindowTabs, id: string) {
  const tab = state.tabs.find((each) => each.id === id);
  if (!tab) {
    throw new Error("no tab");
  }
  const closed = withTabClosed(emptyTabsModel(), groupLayoutOf(state, G), tab, {
    id: TabIdSchema.parse("closed"),
    pathname: "/",
  });
  const without = closeTab(state, id);
  const entry = closed.recentlyClosed[0];
  const reopening =
    entry &&
    reopeningOf(entry, {
      again: (each) => ({ ...each, id: `${each.id}2` }),
      isOpen: () => true,
    });
  return reopening?.kind === "side"
    ? reopenSide(without, reopening.placing)
    : reopening?.kind === "tab"
      ? reopenTab(without, reopening.placing)
      : without;
}

describe("a tab closed and reopened", () => {
  it("comes back at its place on the right side, whatever is on the left", () => {
    const state: WindowTabs = {
      activeByGroup: { [G]: "banana" },
      besideByGroup: { [G]: "apple" },
      tabs: [page("apple"), page("banana", 1), page("cherry", 1)],
    };
    expect(shape(closeThenReopen(state, "banana"))).toEqual([
      "*apple",
      "*banana2 cherry",
    ]);
  });

  it.each([
    ["apple", ["*apple2", "*banana"]],
    ["banana", ["*apple", "*banana2"]],
  ])("brings back the side it was alone on (%s)", (id, sides) => {
    const state: WindowTabs = {
      activeByGroup: { [G]: "apple" },
      besideByGroup: { [G]: "banana" },
      tabs: [page("apple"), page("banana", 1)],
    };
    expect(shape(closeThenReopen(state, id))).toEqual(sides);
  });
});

describe("a tab group closed and reopened", () => {
  const newTab = (id: string, side?: 1): WindowTab => ({
    group: G,
    href: newChatHref(),
    id,
    kind: "screen",
    ...(side === undefined ? {} : { side }),
  });

  it("brings back a split whose other side is a new tab", () => {
    const state: WindowTabs = {
      activeByGroup: { [G]: "apple" },
      besideByGroup: { [G]: "blank" },
      tabs: [newTab("blank"), page("apple", 1)],
    };
    const kept = keptOf(state.tabs);
    const closed = withGroupClosed(
      emptyTabsModel(),
      groupLayoutOf(state, G),
      kept,
      { id: TabIdSchema.parse("closed"), pathname: "/" },
    );
    const entry = closed.recentlyClosed[0];
    const reopening =
      entry &&
      reopeningOf(entry, { again: (each) => each, isOpen: () => false });
    if (reopening?.kind !== "group") {
      throw new Error("not a group");
    }
    expect(
      shape(
        restoreGroup(
          { activeByGroup: {}, tabs: [] },
          G,
          reopening.tabs,
          reopening.ups,
        ),
      ),
    ).toEqual(["*blank", "*apple"]);
  });

  it("keeps nothing of a group of new tabs alone", () => {
    expect(keptOf([newTab("blank"), newTab("other", 1)])).toEqual([]);
  });

  /** The sidebar list after `group` closes, `between` happens, and it comes back as `again`. */
  function listedAfterReopen(
    listed: string[],
    group: string,
    between: (list: string[]) => string[] = (list) => list,
  ) {
    const state: WindowTabs = {
      activeByGroup: { [group]: "apple" },
      groups: { [group]: { name: "Trip" } },
      tabs: [{ ...page("apple"), group }],
    };
    const closed = withGroupClosed(
      emptyTabsModel(),
      groupLayoutOf(state, group),
      state.tabs,
      {
        id: TabIdSchema.parse("closed"),
        name: state.groups?.[group]?.name,
        pathname: "/",
        sidebarPlace: sidebarPlaceOf(listed, group),
      },
    );
    const entry = closed.recentlyClosed[0];
    const reopening =
      entry &&
      reopeningOf(entry, {
        again: (each) => ({ ...each, id: `${each.id}2` }),
        isOpen: () => false,
      });
    if (reopening?.kind !== "group") {
      throw new Error("not a group");
    }
    return {
      listed: listedWith(
        between(listedWithout(listed, group)),
        "again",
        reopening.place,
      ),
      name: reopening.name,
    };
  }

  it("comes back where it was listed, with its name", () => {
    expect(listedAfterReopen(["a", "b", "c", "d"], "c")).toEqual({
      listed: ["a", "b", "again", "d"],
      name: "Trip",
    });
  });

  it("goes under the group that was above it when the one below has closed", () => {
    expect(
      listedAfterReopen(["a", "b", "c", "d"], "c", (list) =>
        listedWithout(list, "d"),
      ).listed,
    ).toEqual(["a", "b", "again"]);
  });

  it("goes above the group that was below it, wherever that has moved", () => {
    expect(
      listedAfterReopen(["a", "b", "c", "d"], "b", () => ["d", "c", "a"])
        .listed,
    ).toEqual(["d", "again", "c", "a"]);
  });

  it("goes to the top when neither neighbor is listed", () => {
    expect(
      listedAfterReopen(["a", "b", "c"], "b", () => ["x", "y"]).listed,
    ).toEqual(["again", "x", "y"]);
  });
});
