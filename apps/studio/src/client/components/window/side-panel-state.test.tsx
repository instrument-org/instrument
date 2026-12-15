import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { act } from "@testing-library/react";
import { installWindowStubs } from "@/tests/window-stubs";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  sidePanelRoomAtomOf,
  sidePanelViewAtom,
  useSidePanel,
} from "./side-panel-state";
import { type GroupOwn, groupLayoutOf } from "@/shared/window/tab-model";

const TABS: WindowTab[] = [
  { group: "one", href: "/apps", id: "a", kind: "screen" },
  { group: "two", href: "/apps", id: "b", kind: "screen" },
  { group: "three", href: "/apps", id: "c", kind: "screen" },
];
// Group two starts with its panel open, as a new chat group does.
const groupOwn: Record<string, GroupOwn> = { two: { sidePanel: true } };

vi.mock("./window-tabs", () => ({
  // Only what the panel reads of the window's tabs.
  useWindowTabs: () => ({
    groupOwn,
    layoutOf: (group: string) =>
      groupLayoutOf({ activeByGroup: {}, tabs: TABS }, group),
    setGroupOwn: (group: string, own: GroupOwn) => {
      groupOwn[group] = { ...groupOwn[group], ...own };
    },
  }),
}));

vi.mock("./extension-side-panel", () => ({
  closeExtensionSidePanel: () => {},
  useExtensionSidePanelOf: () => undefined,
}));

describe("useSidePanel", () => {
  it("floats only the panel of the group the person showed it in", () => {
    const panels: Record<string, ReturnType<typeof useSidePanel>> = {};
    const seen = (group: string, panel: ReturnType<typeof useSidePanel>) => {
      panels[group] = panel;
    };
    function Panel({ group }: { group: string }) {
      seen(group, useSidePanel(group));
      return null;
    }
    const { rerender, store } = renderWithProviders(<Panel group="one" />);
    act(() => {
      store.set(sidePanelRoomAtomOf(1), false);
    });
    act(() => {
      panels.one?.setOpen(true);
    });
    rerender(<Panel group="one" />);
    expect(panels.one?.isFloating).toBe(true);

    rerender(<Panel group="two" />);

    expect(panels.two?.isFloating).toBe(false);
  });
});

// Every way to the chat list (Search Chats, a link, the Chats mark) opens the
// panel through `openChats`, which a private window refuses, as an Incognito
// window shows no history.
describe("the chat list in a private window", () => {
  afterEach(() => {
    installWindowStubs();
  });

  it("is never opened in the side panel", () => {
    Object.defineProperty(window, "api", {
      configurable: true,
      value: { ...window.api, isPrivate: true },
    });
    let panel: ReturnType<typeof useSidePanel> | undefined;
    function Panel() {
      panel = useSidePanel("three");
      return null;
    }
    const { store } = renderWithProviders(<Panel />);
    act(() => {
      panel?.openChats({ search: "weather" });
    });

    expect(groupOwn.three?.sidePanel).toBeUndefined();
    expect(store.get(sidePanelViewAtom("three"))).toBe("home");
  });
});
