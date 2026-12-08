import { type WindowTab } from "@/client/atoms/window";
import { renderWithProviders } from "@/tests/render";
import { describe, expect, it } from "vitest";

import { sidePanelRoomOf, splitOpensBesidePanel } from "./side-panel";
import { sidePanelRoomAtomOf } from "./side-panel-state";
import { groupLayoutOf } from "./tab-model";
import { useSidePanelRoom } from "./use-side-panel-room";
import { type useWindowTabs } from "./window-tabs";

describe("splitOpensBesidePanel", () => {
  it.each([
    // A laptop with the sidebar out: the split keeps the panel's room by the
    // standing rule, but each side would get less than a lone page does.
    { keeps: false, room: 1210 },
    { keeps: false, room: 1543 },
    { keeps: true, room: 1544 },
    // A 2560 display with the sidebar out.
    { keeps: true, room: 2260 },
  ])("keeps a 264 panel in $room of room: $keeps", ({ keeps, room }) => {
    expect(splitOpensBesidePanel(room, 264)).toBe(keeps);
  });

  it("asks more of the room than a split that is already open", () => {
    expect(sidePanelRoomOf(1210, 264, 2)).toBe(true);
    expect(splitOpensBesidePanel(1210, 264)).toBe(false);
  });
});

describe("useSidePanelRoom", () => {
  const TABS: WindowTab[] = [
    { group: "one", href: "/apps", id: "a", kind: "screen" },
    { group: "two", href: "/apps", id: "b", kind: "screen" },
    { group: "two", href: "/files", id: "c", kind: "screen", side: 1 },
  ];
  // Only what the hook reads of the window's tabs.
  const windowTabs = {
    groupOwn: {},
    layoutOf: (group: string) =>
      groupLayoutOf({ activeByGroup: {}, tabs: TABS }, group),
    setGroupOwn: () => {},
  } as unknown as ReturnType<typeof useWindowTabs>;

  function Room({ row }: { row: HTMLDivElement }) {
    useSidePanelRoom({
      groupUp: "one",
      isSidebarOpen: false,
      rowElement: row,
      windowTabs,
    });
    return null;
  }

  it("keeps the room of a split while a group of one side is up", () => {
    const row = document.createElement("div");
    row.style.margin = "0px";
    // Room for the panel beside one side (904) and not beside two (1104).
    window.innerWidth = 1000;
    const { store } = renderWithProviders(<Room row={row} />);
    expect(store.get(sidePanelRoomAtomOf(1))).toBe(true);
    expect(store.get(sidePanelRoomAtomOf(2))).toBe(false);
  });
});
