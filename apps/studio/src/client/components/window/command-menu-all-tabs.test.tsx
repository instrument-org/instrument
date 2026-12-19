import {
  type ChordAnswer,
  windowHoldsAtom,
} from "@/client/atoms/tab-navigation-block";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithDefaultStore } from "@/tests/render";
import { installWindowStubs } from "@/tests/window-stubs";
import { act, fireEvent, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AllTabsMenu } from "./command-menu-all-tabs";

const page = (id: string, group: string, title: string): WindowTab => ({
  group,
  id,
  kind: "page",
  openedAt: 0,
  title,
  url: `https://${id}.example.com/`,
});

/** The window's tabs, the groups it lists in the sidebar's order, and the pinned ones. */
const win = vi.hoisted(
  (): { groups: string[]; pinned: string[]; tabs: WindowTab[] } => ({
    groups: [],
    pinned: [],
    tabs: [],
  }),
);

const shell = vi.hoisted(() => ({
  reopenTab: vi.fn(),
  requestClose: vi.fn(),
  showGroup: vi.fn(),
}));

// Every query stays pending.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

vi.mock("@/client/components/window/shell-context", () => ({
  useShell: () => ({ chatTitles: new Map(), projects: [], ...shell }),
}));

vi.mock("@/client/components/window/window-tabs", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/components/window/window-tabs")
  >()),
  useWindowTabs: () => ({
    active: win.tabs[0],
    allTabs: win.tabs,
    groupOwn: Object.fromEntries(
      win.pinned.map((group) => [group, { pinned: true }]),
    ),
    layoutOf: (group: string) =>
      groupLayoutOf({ activeByGroup: {}, tabs: win.tabs }, group),
  }),
}));

vi.mock("@/client/components/window/tab-groups", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/components/window/tab-groups")
  >()),
  useOpenGroups: () => ({
    elsewhere: [],
    open: win.groups.map((group) => ({
      group,
      kind: "tabs" as const,
      pinned: win.pinned.includes(group),
      title: group,
    })),
  }),
}));

const closeGroups = vi.fn();

// jsdom lays nothing out, so it scrolls nothing into view.
Element.prototype.scrollIntoView = () => undefined;

/** The menu; a new `showTab` draws it again from what the window has now. */
function Menu({ showTab = () => undefined }: { showTab?: () => void }) {
  return (
    <AllTabsMenu
      back={() => undefined}
      close={() => undefined}
      closeGroups={closeGroups}
      field={({ onKeyDown, onValueChange, value }) => (
        <input
          aria-label="Search tabs"
          onChange={(event) => {
            onValueChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
          value={value}
        />
      )}
      listId="all-tabs"
      showTab={showTab}
    />
  );
}

/** Presses a chord the window sends to whatever holds it. */
function press(chord: ChordAnswer["chord"]) {
  act(() => {
    getDefaultStore()
      .get(windowHoldsAtom)
      .at(-1)
      ?.answers?.find((each) => each.chord === chord)
      ?.run();
  });
}

const pickedRow = () =>
  screen.getByRole("option", { selected: true }).textContent;

afterEach(() => {
  installWindowStubs();
  vi.clearAllMocks();
  win.groups = [];
  win.pinned = [];
  win.tabs = [];
});

describe("All Tabs' close chords", () => {
  it("closes the tab picked, as the chord that asked", () => {
    win.groups = ["plans", "reviews"];
    win.tabs = [
      page("a", "plans", "Suite plans"),
      page("b", "plans", "Pricing"),
      page("c", "reviews", "Reviews"),
    ];
    renderWithDefaultStore(<Menu />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowRight" });

    press("closeTab");

    expect(shell.requestClose).toHaveBeenCalledExactlyOnceWith("b", {
      chord: "closeTab",
    });
    expect(closeGroups).not.toHaveBeenCalled();
  });

  it("closes the tab group picked on Close Tab Group's chord", () => {
    win.groups = ["plans", "reviews"];
    win.tabs = [
      page("a", "plans", "Suite plans"),
      page("c", "reviews", "Reviews"),
    ];
    renderWithDefaultStore(<Menu />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });

    press("closeGroup");

    expect(closeGroups).toHaveBeenCalledExactlyOnceWith(
      ["reviews"],
      undefined,
      "closeGroup",
    );
    expect(shell.requestClose).not.toHaveBeenCalled();
  });

  it("picks the row after a tab group once the close has taken it", () => {
    win.groups = ["plans", "reviews", "notes"];
    win.tabs = [
      page("a", "plans", "Suite plans"),
      page("c", "reviews", "Reviews"),
      page("d", "notes", "Notes"),
    ];
    const { rerender } = renderWithDefaultStore(<Menu />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });
    expect(pickedRow()).toContain("Reviews");

    press("closeGroup");
    // Nothing moves while the close is still asking.
    expect(pickedRow()).toContain("Reviews");
    win.groups = ["plans", "notes"];
    win.tabs = win.tabs.filter((tab) => tab.group !== "reviews");
    rerender(<Menu showTab={() => undefined} />);

    expect(pickedRow()).toContain("Notes");
  });

  it("asks for a second press before closing a pinned tab group's only tab", () => {
    win.groups = ["plans"];
    win.pinned = ["plans"];
    win.tabs = [page("a", "plans", "Suite plans")];
    renderWithDefaultStore(<Menu />);

    press("closeTab");
    expect(shell.requestClose).not.toHaveBeenCalled();

    press("closeTab");
    expect(shell.requestClose).toHaveBeenCalledExactlyOnceWith("a", {
      chord: "closeTab",
    });
  });

  it("brings the last close back on Reopen Closed Tab's chord", () => {
    win.groups = ["plans"];
    win.tabs = [page("a", "plans", "Suite plans")];
    renderWithDefaultStore(<Menu />);

    press("reopenTab");

    expect(shell.reopenTab).toHaveBeenCalledTimes(1);
  });
});
