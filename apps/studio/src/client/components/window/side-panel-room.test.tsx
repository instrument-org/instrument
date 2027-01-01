import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { useAtomValue } from "jotai";
import { act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  SidePanelFloat,
  sidePanelRoomOf,
  splitOpensBesidePanel,
} from "./side-panel";
import { sidePanelRoomAtomOf, useSidePanel } from "./side-panel-state";
import { type GroupOwn, groupLayoutOf } from "@/shared/window/tab-model";
import {
  useSidePanelRoom,
  useSidePanelRoomAtStart,
} from "./use-side-panel-room";
import { type useWindowTabs } from "./window-tabs";

const shellTabs = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock("./window-tabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./window-tabs")>()),
  useWindowTabs: () => shellTabs.current,
}));

vi.mock("./extension-side-panel", () => ({
  closeExtensionSidePanel: () => {},
  useExtensionSidePanelOf: () => undefined,
}));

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

  it.each<[string, GroupOwn, boolean | undefined]>([
    ["puts the panel away", {}, undefined],
    [
      "leaves the panel of the group for links",
      { forOutsideLinks: true },
      true,
    ],
  ])("%s as a split opens with no room beside it", (_label, kind, left) => {
    const own: Record<string, GroupOwn> = { one: { ...kind, sidePanel: true } };
    const withSides = (tabs: WindowTab[]) => ({
      ...windowTabs,
      groupOwn: own,
      layoutOf: (group: string) =>
        groupLayoutOf({ activeByGroup: {}, tabs }, group),
      setGroupOwn: (group: string, change: GroupOwn) => {
        own[group] = { ...own[group], ...change };
      },
    });
    function Shell({ tabs }: { tabs: WindowTab[] }) {
      useSidePanelRoom({
        groupUp: "one",
        isSidebarOpen: false,
        windowTabs: withSides(tabs),
      });
      return null;
    }
    window.innerWidth = 1000;
    const { rerender } = renderWithProviders(<Shell tabs={TABS} />);
    expect(own.one?.sidePanel).toBe(true);
    rerender(
      <Shell
        tabs={[
          ...TABS,
          { group: "one", href: "/files", id: "d", kind: "screen", side: 1 },
        ]}
      />,
    );
    expect(own.one?.sidePanel).toBe(left);
  });

  describe("a panel out of the way as the sidebar moves", () => {
    /** Group one with its panel open in a window `width` wide. */
    function panelIn(width: number, sidebar: boolean) {
      const own: Record<string, GroupOwn> = { one: { sidePanel: true } };
      const tabs = {
        ...windowTabs,
        groupOwn: own,
        setGroupOwn: (group: string, change: GroupOwn) => {
          own[group] = { ...own[group], ...change };
        },
      };
      shellTabs.current = tabs;
      let panel: ReturnType<typeof useSidePanel> | undefined;
      const seen = (next: ReturnType<typeof useSidePanel>) => {
        panel = next;
      };
      function Shell({ isSidebarOpen }: { isSidebarOpen: boolean }) {
        useSidePanelRoomAtStart(isSidebarOpen);
        seen(useSidePanel("one"));
        useSidePanelRoom({ groupUp: "one", isSidebarOpen, windowTabs: tabs });
        return null;
      }
      window.innerWidth = width;
      const { rerender } = renderWithProviders(
        <Shell isSidebarOpen={sidebar} />,
      );
      return {
        resize: (to: number) => {
          window.innerWidth = to;
          act(() => {
            window.dispatchEvent(new Event("resize"));
          });
        },
        setPanel: (open: boolean) => {
          act(() => {
            panel?.setOpen(open);
          });
        },
        setSidebar: (open: boolean) => {
          rerender(<Shell isSidebarOpen={open} />);
        },
        shown: () =>
          panel?.isOpen ? "beside" : panel?.isFloating ? "floating" : "none",
      };
    }

    it("stays away as the sidebar hides, until the window has room for both", () => {
      const { resize, setSidebar, shown } = panelIn(1240, true);
      expect(shown()).toBe("beside");
      resize(1000);
      expect(shown()).toBe("none");
      setSidebar(false);
      expect(shown()).toBe("none");
      resize(1100);
      expect(shown()).toBe("none");
      resize(1240);
      expect(shown()).toBe("beside");
    });

    it("trades places with the sidebar that took its room", () => {
      const { setSidebar, shown } = panelIn(1000, false);
      expect(shown()).toBe("beside");
      setSidebar(true);
      expect(shown()).toBe("none");
      setSidebar(false);
      expect(shown()).toBe("beside");
    });

    it("opens beside the group when asked for after the sidebar hid", () => {
      const { setPanel, setSidebar, shown } = panelIn(1000, true);
      setSidebar(false);
      setPanel(true);
      expect(shown()).toBe("beside");
    });

    it("goes beside the group from floating as the sidebar hides", () => {
      const { setPanel, setSidebar, shown } = panelIn(1000, true);
      setPanel(true);
      expect(shown()).toBe("floating");
      setSidebar(false);
      expect(shown()).toBe("beside");
    });
  });
});

describe("SidePanelFloat", () => {
  const showing = (hrefs: Record<string, string>) => {
    shellTabs.current = {
      layoutOf: (group: string) =>
        groupLayoutOf(
          {
            activeByGroup: {},
            tabs: Object.entries(hrefs).map(([each, href]) => ({
              group: each,
              href,
              id: `tab_${each}`,
              kind: "screen" as const,
            })),
          },
          group,
        ),
    };
  };

  it("closes as the tab up goes on, and stays as another group comes up", () => {
    const onClose = vi.fn();
    showing({ one: "/apps", two: "/files" });
    const { rerender } = renderWithProviders(
      <SidePanelFloat group="one" onClose={onClose} />,
    );
    rerender(<SidePanelFloat group="two" onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();
    showing({ one: "/apps", two: "/chats" });
    // A new callback, so the change of tabs is read.
    rerender(
      <SidePanelFloat
        group="two"
        onClose={() => {
          onClose();
        }}
      />,
    );
    expect(onClose).toHaveBeenCalledOnce();
  });
});
