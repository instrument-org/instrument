import {
  commandMenuAllTabsAtom,
  commandMenuEscapeAtom,
  commandMenuTabActionsAtom,
} from "@/client/atoms/command-menu";
import { type ComponentProps } from "react";
import {
  type ChordAnswer,
  windowHoldsAtom,
} from "@/client/atoms/tab-navigation-block";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithDefaultStore } from "@/tests/render";
import { installWindowStubs } from "@/tests/window-stubs";
import { act, fireEvent, screen, within } from "@testing-library/react";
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

/** The window's tabs, the groups it lists in the sidebar's order, the pinned ones, and the tab up when that is not the first. */
const win = vi.hoisted(
  (): {
    groups: string[];
    pinned: string[];
    tabs: WindowTab[];
    up?: string;
  } => ({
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
    active: win.tabs.find((tab) => tab.id === win.up) ?? win.tabs[0],
    allTabs: win.tabs,
    groupOwn: Object.fromEntries(
      win.pinned.map((group) => [group, { pinned: true }]),
    ),
    layoutOf: (group: string) =>
      groupLayoutOf({ activeByGroup: {}, tabs: win.tabs }, group),
  }),
}));

vi.mock("@/client/components/window/side-panel-state", () => ({
  useSidePanel: () => ({ isOpen: false }),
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

/** What the command menu's commands offer for the tab they are given: its id and what running it calls. */
const menu = vi.hoisted(() => ({
  commands: [] as { id: string; label: string; run: () => void }[],
  tab: undefined as string | undefined,
}));

vi.mock("@/client/components/window/command-menu-commands", () => ({
  useMenuCommands: ({ tab }: { tab: undefined | WindowTab }) => {
    menu.tab = tab?.id;
    return {
      commands: menu.commands.map((command) => ({ ...command, icon: null })),
      split: undefined,
    };
  },
}));

const closeGroups = vi.fn();
const close = vi.fn();
const back = vi.fn();

// jsdom lays nothing out, so it scrolls nothing into view.
Element.prototype.scrollIntoView = () => undefined;

/** The menu; a new `showTab` draws it again from what the window has now. */
function Menu({
  showTab = () => undefined,
}: {
  showTab?: (tab: WindowTab) => void;
}) {
  return (
    <AllTabsMenu
      back={back}
      close={close}
      closeGroups={closeGroups}
      field={({ isActions, onKeyDown, onValueChange, value }) => (
        <input
          aria-label={isActions ? "Search actions" : "Search tabs"}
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

/** The list the field moves through: the tab groups, or the actions in their place. */
const menuList = () =>
  within(
    screen.queryByRole("listbox", { name: "Actions" }) ??
      screen.getByRole("listbox", { name: "Tab groups" }),
  );
const pickedRow = () =>
  menuList().getByRole("option", { selected: true }).textContent;
/** The tab ringed among the pictures. */
const ringed = () =>
  within(screen.getByRole("listbox", { name: "Tabs" })).getByRole("option", {
    selected: true,
  }).textContent;

afterEach(() => {
  installWindowStubs();
  vi.clearAllMocks();
  getDefaultStore().set(commandMenuAllTabsAtom, false);
  menu.commands = [];
  win.groups = [];
  win.pinned = [];
  win.tabs = [];
  win.up = undefined;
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
    // In among the pictures, then along them.
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowRight" });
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

/** The command menu's chord over All Tabs, as the window answers it. */
function askForActions() {
  act(() => {
    getDefaultStore().set(commandMenuAllTabsAtom, true);
    getDefaultStore().set(commandMenuTabActionsAtom, true);
  });
}

const options = () =>
  menuList()
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("All Tabs' actions", () => {
  const twoGroups = () => {
    win.groups = ["plans", "reviews"];
    win.tabs = [
      page("a", "plans", "Suite plans"),
      page("b", "plans", "Pricing"),
      page("c", "reviews", "Reviews"),
    ];
  };

  it("lists the actions of the tab picked, a tab group away from the one on screen", () => {
    twoGroups();
    menu.commands = [
      { id: "pin-tab-group", label: "Pin Tab Group", run: vi.fn() },
      // Acts on the tab on screen, so it is not the picked tab's to offer.
      { id: "new-tab-in-split", label: "New Tab in Split", run: vi.fn() },
    ];
    renderWithDefaultStore(<Menu />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });

    askForActions();

    expect(menu.tab).toBe("c");
    expect(options()).toEqual(["Switch to Tab↩", "Pin Tab Group"]);
  });

  it("closes the tab picked from Close Tab, which the menu bar's closes on screen", () => {
    twoGroups();
    const onScreen = vi.fn();
    menu.commands = [{ id: "close-tab", label: "Close Tab", run: onScreen }];
    renderWithDefaultStore(<Menu />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });
    askForActions();

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });

    expect(shell.requestClose).toHaveBeenCalledExactlyOnceWith("c", {
      chord: "closeTab",
    });
    expect(onScreen).not.toHaveBeenCalled();
  });

  it("goes back to the tab groups once an action has run, the words typed for them kept", () => {
    twoGroups();
    const pin = vi.fn();
    menu.commands = [
      { id: "close-other-tabs", label: "Close Other Tabs", run: vi.fn() },
      { id: "pin-tab-group", label: "Pin Tab Group", run: pin },
    ];
    renderWithDefaultStore(<Menu />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "pricing" },
    });
    askForActions();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "pin" } });
    expect(options()).toEqual(["Pin Tab Group"]);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });

    expect(pin).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("pricing")).toBeDefined();
    expect(screen.getByRole("listbox", { name: "Tab groups" })).toBeDefined();
  });

  it("goes away for an action that brings another tab group up", () => {
    twoGroups();
    const duplicate = vi.fn();
    menu.commands = [
      {
        id: "duplicate-tab-group",
        label: "Duplicate Tab Group",
        run: duplicate,
      },
    ];
    renderWithDefaultStore(<Menu />);
    askForActions();

    fireEvent.click(
      screen.getByRole("option", { name: "Duplicate Tab Group" }),
    );

    expect(duplicate).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("hands Move Tab to Tab Group… to the menu's own list of tab groups", () => {
    twoGroups();
    const move = vi.fn();
    menu.commands = [
      { id: "move-tab-to-group", label: "Move Tab to Tab Group…", run: move },
    ];
    renderWithDefaultStore(<Menu />);
    askForActions();

    fireEvent.click(
      screen.getByRole("option", { name: "Move Tab to Tab Group…" }),
    );

    expect(move).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it("goes back to the tab groups on Backspace in the empty field", () => {
    twoGroups();
    renderWithDefaultStore(<Menu />);
    askForActions();
    expect(screen.getByRole("listbox", { name: "Actions" })).toBeDefined();

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Backspace" });

    expect(screen.getByRole("listbox", { name: "Tab groups" })).toBeDefined();
    expect(back).not.toHaveBeenCalled();
  });
});

describe("All Tabs' list", () => {
  const showTab = vi.fn<ComponentProps<typeof AllTabsMenu>["showTab"]>();
  const threeGroups = () => {
    win.groups = ["plans", "reviews", "notes"];
    win.tabs = [
      page("a", "plans", "Plans draft"),
      page("b", "plans", "Plans final"),
      page("c", "reviews", "Reviews"),
      page("d", "notes", "Notes"),
    ];
  };
  const field = () => screen.getByRole<HTMLInputElement>("textbox");
  const key = (name: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(field(), { key: name, ...init });
  const shown = () => showTab.mock.calls.map(([tab]) => tab.id);

  it("opens on the tab group on screen, and on the first one found once words are typed", () => {
    threeGroups();
    win.up = "d";
    renderWithDefaultStore(<Menu showTab={showTab} />);
    expect(pickedRow()).toContain("Notes");

    fireEvent.change(field(), { target: { value: "plans" } });
    expect(pickedRow()).toContain("Plans draft");

    fireEvent.change(field(), { target: { value: "" } });
    expect(pickedRow()).toContain("Notes");
  });

  it("opens on the first row when the tab group on screen is not listed", () => {
    threeGroups();
    win.tabs = [...win.tabs, page("x", "elsewhere", "Elsewhere")];
    win.up = "x";
    renderWithDefaultStore(<Menu showTab={showTab} />);

    expect(pickedRow()).toContain("Plans draft");
  });

  it("switches on Return to the tab in front in the tab group picked", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    key("ArrowDown");
    key("Enter");

    expect(shown()).toEqual(["c"]);
    expect(showTab.mock.calls[0]?.[1]).toEqual({ isOwnSwitch: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("stops at the list's ends and goes to either end with Cmd", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    key("ArrowDown", { metaKey: true });
    expect(pickedRow()).toContain("Notes");
    key("ArrowDown");
    expect(pickedRow()).toContain("Notes");
    key("ArrowUp", { metaKey: true });
    expect(pickedRow()).toContain("Plans draft");
  });

  /** One tab group of `count` tabs, called 1, 2 and so on. */
  const tabsOf = (count: number) => {
    win.groups = ["plans"];
    win.tabs = Array.from({ length: count }, (_each, at) =>
      page(`t${(at + 1).toString()}`, "plans", (at + 1).toString()),
    );
  };

  it.each([
    // Two across: 1 2 / 3 4.
    { count: 4, keys: "Right Right Down Left Up", tabs: "1 2 4 3 1" },
    // Three across, the last row short: 1 2 3 / 4 5.
    { count: 5, keys: "Right Right Right Right Down", tabs: "1 2 3 3 5" },
    // Nothing is under the last row, nor over the first.
    { count: 5, keys: "Right Up Down Down", tabs: "1 1 4 4" },
  ])(
    "goes among $count pictures by where they stand: $keys",
    ({ count, keys, tabs }) => {
      tabsOf(count);
      renderWithDefaultStore(<Menu showTab={showTab} />);

      const went = keys.split(" ").map((name) => {
        key(`Arrow${name}`);
        return ringed();
      });

      expect(went.join(" ")).toBe(tabs);
      key("Enter");
      expect(shown()).toEqual([`t${tabs.split(" ").at(-1) ?? ""}`]);
    },
  );

  it.each([
    ["Left at a row's start", () => key("ArrowLeft")],
    [
      "Escape",
      () => {
        act(() => {
          getDefaultStore().set(commandMenuEscapeAtom);
        });
      },
    ],
  ])("steps out of the pictures on %s, to the tab in front", (_by, out) => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);
    key("ArrowRight");
    key("ArrowDown");
    expect(pickedRow()).toContain("Plans draft");

    out();
    key("ArrowDown");

    expect(pickedRow()).toContain("Reviews");
  });

  it("rings the tab after the one a close took", () => {
    tabsOf(3);
    const { rerender } = renderWithDefaultStore(<Menu showTab={showTab} />);
    key("ArrowRight");
    key("ArrowRight");
    expect(ringed()).toBe("2");

    press("closeTab");
    win.tabs = win.tabs.filter((tab) => tab.id !== "t2");
    rerender(<Menu showTab={() => undefined} />);

    expect(ringed()).toBe("3");
  });

  it("closes a tab from the X on its picture and a tab group from its row's", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    fireEvent.click(screen.getByRole("button", { name: "Close Plans final" }));
    expect(shell.requestClose).toHaveBeenCalledExactlyOnceWith("b");

    const row = screen.getByRole("option", { name: /Reviews/ });
    fireEvent.click(
      within(row).getByRole("button", { name: "Close Tab Group" }),
    );
    expect(closeGroups).toHaveBeenCalledExactlyOnceWith(["reviews"]);
    expect(close).not.toHaveBeenCalled();
  });

  it("lists the tab groups the words find, the tab they found picked", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    fireEvent.change(field(), { target: { value: "final" } });
    expect(options()).toHaveLength(1);
    key("Enter");

    expect(shown()).toEqual(["b"]);
  });

  it("leaves Left and Right to the caret in typed words until Right at their end", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);
    fireEvent.change(field(), { target: { value: "plans" } });

    // `fireEvent` answers false once the key was taken from the caret.
    field().setSelectionRange(0, 0);
    expect(key("ArrowRight")).toBe(true);
    field().setSelectionRange(5, 5);
    expect(key("ArrowRight")).toBe(false);
    // Left steps out of the pictures, and is the caret's again from there.
    expect(key("ArrowLeft")).toBe(false);
    expect(key("ArrowLeft")).toBe(true);

    key("ArrowRight");
    key("ArrowRight");
    key("Enter");
    expect(shown()).toEqual(["b"]);
  });

  it("goes back to the command menu on Backspace in the empty field", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    key("Backspace");

    expect(back).toHaveBeenCalledTimes(1);
  });

  it("brings a tab group up from a click on its row", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    fireEvent.click(screen.getByRole("option", { name: /Reviews/ }));

    expect(shell.showGroup).toHaveBeenCalledExactlyOnceWith("reviews", {
      from: "plans",
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("picks the row under the pointer only once the pointer has moved", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);
    const row = screen.getByRole("option", { name: /Reviews/ });

    // The rows coming up under a pointer at rest send moves to where it is.
    fireEvent.mouseMove(row, { screenX: 40, screenY: 90 });
    fireEvent.mouseMove(row, { screenX: 40, screenY: 90 });
    expect(pickedRow()).toContain("Plans draft");

    fireEvent.mouseMove(row, { screenX: 41, screenY: 90 });
    expect(pickedRow()).toContain("Reviews");
  });

  it("does nothing on Return when the words find no tab group", () => {
    threeGroups();
    renderWithDefaultStore(<Menu showTab={showTab} />);

    fireEvent.change(field(), { target: { value: "zzz" } });
    expect(screen.queryAllByRole("option")).toEqual([]);
    key("Enter");

    expect(close).not.toHaveBeenCalled();
  });
});
