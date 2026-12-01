import { addTab, emptyTabsModel } from "@/client/lib/tabs-model";
import { TabIdSchema } from "@/shared/tabs";
import { expect, it } from "vitest";

import { keptTabsOf } from "./tabs";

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
