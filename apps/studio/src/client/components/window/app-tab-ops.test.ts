import { addTab, emptyTabsModel } from "@/client/lib/tabs-model";
import { TabIdSchema } from "@/shared/tabs";
import { expect, it } from "vitest";

import { keptTabsOf } from "./app-tab-ops";

const initial = addTab(emptyTabsModel(), {
  id: TabIdSchema.parse("first"),
  pathname: "/chats/",
});

it("opens on its first tab, with the closes an agent made, where main kept no tabs for it yet", () => {
  const closed = { closedAt: 1, id: "agent", pathname: "/groups/z" };
  expect(
    keptTabsOf(
      { recentlyClosed: [closed], selectedId: null, tabs: [] },
      initial,
    ),
  ).toEqual({ ...initial, recentlyClosed: [closed] });
});

it("opens on its first tab where the kept value does not parse", () => {
  expect(keptTabsOf({ tabs: "no" }, initial)).toBe(initial);
});

it("leaves out a tab on a website opened at the window's own level", () => {
  const site = { id: "site", pathname: "/sites/abc" };
  const chat = { id: "chat", pathname: "/chats/" };
  expect(
    keptTabsOf(
      {
        recentlyClosed: [{ ...site, closedAt: 1 }],
        selectedId: "site",
        tabs: [site, chat],
      },
      initial,
    ),
  ).toEqual({ recentlyClosed: [], selectedId: "chat", tabs: [chat] });
});

it("opens on its first tab where every kept tab was on such a website", () => {
  expect(
    keptTabsOf(
      {
        recentlyClosed: [],
        selectedId: "site",
        tabs: [{ id: "site", pathname: "/sites/abc" }],
      },
      initial,
    ),
  ).toEqual(initial);
});
