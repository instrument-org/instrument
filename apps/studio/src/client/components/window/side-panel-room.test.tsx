import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { useAtomValue } from "jotai";
import { describe, expect, it } from "vitest";

import { sidePanelRoomOf, splitOpensBesidePanel } from "./side-panel";
import { sidePanelRoomAtomOf } from "./side-panel-state";
import { groupLayoutOf } from "@/shared/window/tab-model";
import {
  useSidePanelRoom,
  useSidePanelRoomAtStart,
} from "./use-side-panel-room";
import { type useWindowTabs } from "./window-tabs";

describe("splitOpensBesidePanel", () => {
  it.each([
    // A laptop with the sidebar out: the split keeps the panel's room by the
    // standing rule, but each side would get less than a lone page does.
    { keeps: false, room: 1210 },
    { keeps: false, room: 1383 },
    { keeps: true, room: 1384 },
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

  function Room({ isSidebarOpen = false }: { isSidebarOpen?: boolean }) {
    useSidePanelRoom({ groupUp: "one", isSidebarOpen, windowTabs });
    return null;
  }

  it("keeps the room of a split while a group of one side is up", () => {
    // Room for the panel beside one side (840) and not beside two (1120).
    window.innerWidth = 1000;
    const { store } = renderWithProviders(<Room />);
    expect(store.get(sidePanelRoomAtomOf(1))).toBe(true);
    expect(store.get(sidePanelRoomAtomOf(2))).toBe(false);
  });

  it("has room for the panel in a new window with the sidebar out, to spare", () => {
    // A new window's width (1240), less a little for a system that sizes it
    // narrower, with the sidebar and panel at their default widths.
    window.innerWidth = 1240 - 40;
    const { store } = renderWithProviders(<Room isSidebarOpen />);
    expect(store.get(sidePanelRoomAtomOf(1))).toBe(true);
  });

  it("knows a window has no room for the panel the first time it is rendered", () => {
    const rendered: boolean[] = [];
    function Shell() {
      useSidePanelRoomAtStart(false);
      const hasRoom = useAtomValue(sidePanelRoomAtomOf(1));
      useSidePanelRoom({ groupUp: "one", isSidebarOpen: false, windowTabs });
      rendered.push(hasRoom);
      return null;
    }
    window.innerWidth = 800;
    renderWithProviders(<Shell />);
    expect(new Set(rendered)).toEqual(new Set([false]));
  });
});
