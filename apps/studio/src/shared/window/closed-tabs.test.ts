import { type WindowTab } from "./window-tab";
import { emptyTabsModel } from "@/shared/tabs-model";
import { TabIdSchema } from "@/shared/tabs";
import { describe, expect, it } from "vitest";

import {
  keptOf,
  reopeningOf,
  sidebarPlaceOf,
  withGroupClosed,
  withoutTabs,
  withSideClosed,
  withTabClosed,
} from "./closed-tabs";
import { closedSideOf } from "./closed-entry";
import { listedWith, TAB_GROUP_LIST_OPS } from "./tab-group-list-ops";
import {
  closeTab,
  groupLayoutOf,
  reopenSide,
  restoreGroup,
  reopenTab,
  type WindowTabs,
} from "./tab-model";
import { newChatHref } from "./window-href";

/** A list of groups without one, as closing it unlists it. */
const unlisted = (list: readonly string[], group: string) => [
  ...(TAB_GROUP_LIST_OPS.unlistGroups(list, { groups: [group] }) ?? []),
];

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
        between(unlisted(listed, group)),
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
        unlisted(list, "d"),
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

describe("a closed entry without some of its tabs", () => {
  const entryOf = (state: WindowTabs) =>
    withGroupClosed(emptyTabsModel(), groupLayoutOf(state, G), state.tabs, {
      id: TabIdSchema.parse("closed"),
      pathname: "/",
    }).recentlyClosed[0];
  /** What comes back of a group closed with these tabs, without those named. */
  const backWithout = (state: WindowTabs, ...left: string[]) => {
    const entry = entryOf(state);
    const some = entry && withoutTabs(entry, ({ id }) => left.includes(id));
    const reopening =
      some && reopeningOf(some, { again: (each) => each, isOpen: () => false });
    return reopening?.kind === "group"
      ? shape(
          restoreGroup(
            { activeByGroup: {}, tabs: [] },
            G,
            reopening.tabs,
            reopening.ups,
          ),
        )
      : reopening;
  };
  const group: WindowTabs = {
    activeByGroup: { [G]: "cherry" },
    besideByGroup: { [G]: "banana" },
    tabs: [page("apple"), page("banana"), page("cherry", 1), page("fig", 1)],
  };

  it("has the same tabs up as it had, by tab and never by place", () => {
    expect(backWithout(group, "apple")).toEqual(["*banana", "*cherry fig"]);
  });

  it("has the same tab up on a side closed alone", () => {
    const layout = groupLayoutOf(group, G);
    const [entry] = withSideClosed(
      emptyTabsModel(),
      layout,
      0,
      layout.sides[0]?.tabs ?? [],
      { id: TabIdSchema.parse("closed"), pathname: "/" },
    ).recentlyClosed;
    const left = entry && withoutTabs(entry, ({ id }) => id === "apple");
    expect(left && closedSideOf(left)).toMatchObject({
      tabs: [{ id: "banana" }],
      up: 0,
    });
  });

  it("is none once every tab is left out, a tab closed alone too", () => {
    const [, , , fig] = group.tabs;
    const place = { id: TabIdSchema.parse("closed"), pathname: "/" };
    const alone =
      fig &&
      withTabClosed(emptyTabsModel(), groupLayoutOf(group, G), fig, place);
    for (const entry of [entryOf(group), alone?.recentlyClosed[0]]) {
      expect(entry).toBeDefined();
      expect(entry && withoutTabs(entry, () => true)).toBeUndefined();
    }
  });
});
