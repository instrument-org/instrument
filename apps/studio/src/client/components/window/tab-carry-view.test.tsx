import { type Tab, type TabId } from "@/shared/tabs";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const { appTabsAtom, seedAppTabsAtom } = await import("./app-tabs");
const { stripIndexAt } = await import("./tab-carry-view");

const store = getDefaultStore();
const asTab = (id: string) => ({ id, pathname: `/${id}` }) as Tab;
const asId = (id: string) => id as TabId;
const indexAt = (x: number, tabs: readonly Tab[], held: TabId) =>
  stripIndexAt(x, tabs, held, document.body);

/** Lays the strip's tabs out 100px wide each, as the layout has them. */
function layOutStrip(ids: string[]) {
  document.body.innerHTML = `<div role="tablist">${ids
    .map((id) => `<div data-tab-key="${id}"></div>`)
    .join("")}</div>`;
  const list = document.querySelector("[role=tablist]") as HTMLElement;
  list.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;
  document.querySelectorAll("[data-tab-key]").forEach((element, index) => {
    Object.defineProperty(element, "offsetLeft", { value: index * 100 });
    Object.defineProperty(element, "offsetWidth", { value: 100 });
  });
}

beforeEach(() => {
  store.set(seedAppTabsAtom, (current) => ({
    ...current,
    recentlyClosed: [],
    selectedId: asId("a"),
    tabs: [asTab("a"), asTab("b"), asTab("c")],
  }));
  layOutStrip(["a", "b", "c"]);
});

describe("where a held tab stands along a strip", () => {
  it.each([
    ["first, before the next tab's middle", "a", 40, 0],
    ["first, past the next tab's middle", "a", 60, 1],
    ["first, past every tab's middle", "a", 160, 2],
    ["in the middle, before the first tab's middle", "b", 40, 0],
    ["in the middle, past the first tab's middle", "b", 60, 1],
    ["in the middle, past the last tab's middle", "b", 160, 2],
  ])(
    "takes the others as they would stand without it: %s",
    (_case, held, x, at) => {
      expect(indexAt(x, store.get(appTabsAtom).tabs, asId(held))).toBe(at);
    },
  );

  // Asked again with the tab where the answer put it, it answers the same, or
  // the strip would never come to rest.
  it.each([40, 60, 160])("comes to rest with the pointer at %i", (x) => {
    const { tabs } = store.get(appTabsAtom);
    const others = tabs.filter((tab) => tab.id !== "a").map((tab) => tab.id);
    const at = indexAt(x, tabs, asId("a"));
    layOutStrip(others.toSpliced(at, 0, asId("a")));
    expect(indexAt(x, tabs, asId("a"))).toBe(at);
  });

  // A tab back on its row is placed by its left edge, which keeps it in its own
  // slot until it is half a slot and a little off, either way, so that it does not
  // change places back and forth with a pointer resting at the middle of the next.
  it.each([
    ["in its own slot", "a", 0, 0],
    ["in its own slot", "b", 100, 1],
    ["in its own slot", "c", 200, 2],
    ["at half a slot right", "b", 150, 1],
    ["just under the mark right", "b", 157, 1],
    ["just over the mark right", "b", 159, 2],
    ["at half a slot left", "b", 50, 1],
    ["just under the mark left", "b", 43, 1],
    ["just over the mark left", "b", 41, 0],
  ])("given a tab's left edge: %s, %s at %i", (_case, held, left, at) => {
    expect(indexAt(left, store.get(appTabsAtom).tabs, asId(held))).toBe(at);
  });

  it("takes the tabs where a row that scrolls has moved them", () => {
    document.body.innerHTML = `<div role="tablist"><div data-strip-scroller>${[
      "a",
      "b",
      "c",
    ]
      .map((id) => `<div data-tab-key="${id}"></div>`)
      .join("")}</div></div>`;
    const list = document.querySelector("[role=tablist]") as HTMLElement;
    list.getBoundingClientRect = () => ({ left: 0, width: 150 }) as DOMRect;
    const scroller = document.querySelector(
      "[data-strip-scroller]",
    ) as HTMLElement;
    Object.defineProperty(scroller, "scrollLeft", { value: 100 });
    document.querySelectorAll("[data-tab-key]").forEach((element, index) => {
      Object.defineProperty(element, "offsetLeft", { value: index * 100 });
      Object.defineProperty(element, "offsetWidth", { value: 100 });
    });
    // Scrolled a tab along, "b" and "c" stand at -100 and 0 without "a",
    // so a left edge at 40 is past "b"'s middle and one at 60 past "c"'s.
    expect(indexAt(40, store.get(appTabsAtom).tabs, asId("a"))).toBe(1);
    expect(indexAt(60, store.get(appTabsAtom).tabs, asId("a"))).toBe(2);
  });
});
