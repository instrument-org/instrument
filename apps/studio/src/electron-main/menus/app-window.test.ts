import { CODE_EDITOR_FOCUS_CHANNEL } from "@/shared/constants";
import { MENU_ACTION_IDS, type MenuActionId } from "@/shared/menu-actions";
import {
  type Input,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

const inFront = vi.hoisted(() => ({
  window: null as null | {
    isDestroyed: () => boolean;
    webContents: { focus?: () => void; id: number };
  },
}));
const quit = vi.hoisted(() => vi.fn<() => void>());
vi.mock("electron", () => ({
  app: { quit },
  BrowserWindow: class {
    static fromWebContents = () => ({
      isDestroyed: () => false,
      webContents: { id: 1 },
    });
    static getFocusedWindow = () => inFront.window;
    isDestroyed = () => false;
    webContents = { id: 1 };
  },
  nativeImage: { createMenuSymbol: () => ({}) },
}));
const publish = vi.hoisted(() =>
  vi.fn<(name: string, data: unknown) => void>(),
);
vi.mock("@/electron-main/rpc/publisher", () => ({ publisher: { publish } }));
const bookmarksBar = vi.hoisted(() => ({ shown: true }));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  isDeveloperMode: () => false,
  showsBookmarksBar: () => bookmarksBar.shown,
  toggleBookmarksBar: () => {
    bookmarksBar.shown = !bookmarksBar.shown;
  },
}));
const recordPersonAction = vi.hoisted(() =>
  vi.fn<(action: unknown) => boolean>(),
);
vi.mock("@/electron-main/lib/actions", () => ({ recordPersonAction }));
vi.mock("@/electron-main/lib/setup-state", () => ({ isSetupUp: () => false }));
vi.mock("./other-window", () => ({
  createOtherWindowViewMenu: () => ({ label: "View", submenu: [] }),
}));
vi.mock("./utils", () => ({
  withAppMenu: (menus: unknown[]) => [{ label: "App" }, ...menus],
  createDevToolsMenu: () => [],
  createEditMenu: (more: unknown[] = []) => ({ label: "Edit", submenu: more }),
  createHelpMenu: () => ({ label: "Help" }),
  createWindowMenu: () => [],
}));

const PLATFORM = process.platform;

/** Every row under a menu, a submenu's rows after the row that opens it. */
function submenuRows(
  menu: MenuItemConstructorOptions,
): MenuItemConstructorOptions[] {
  return Array.isArray(menu.submenu)
    ? menu.submenu.flatMap((item) => [item, ...submenuRows(item)])
    : [];
}

const NO_WINDOW_ACTIONS = {
  canMerge: false,
  canReopenClosed: false,
  hasScheduledChats: false,
  isAnswered: () => true,
  mergeAll: () => {},
  offered: new Map(),
  openHelp: () => {},
  openWindows: [],
  openNew: () => {},
  openNewWithChat: () => {},
  openNewScheduledChat: () => {},
  reopenClosed: () => {},
  reopenEntry: () => {},
  recentlyClosed: [],
  reopenClosedWindow: () => {},
};

afterEach(() => {
  Object.defineProperty(process, "platform", { value: PLATFORM });
  bookmarksBar.shown = true;
  recordPersonAction.mockClear();
});

/** The command a publish on the window's stream carried. */
function commandOf(published: unknown) {
  return published !== null &&
    typeof published === "object" &&
    "command" in published
    ? published.command
    : null;
}

type Press = Pick<Input, "alt" | "code" | "control" | "key" | "meta" | "shift">;

/**
 * The window's chord binder as it loads on `platform`, bound to a stand-in
 * for the window's web contents that takes key presses and the renderer's
 * word on a code editor's focus.
 */
async function windowOn(platform: NodeJS.Platform) {
  Object.defineProperty(process, "platform", { value: platform });
  vi.resetModules();
  const { bindAppWindowChords } = await import("./app-window");
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const ipc = new Map<string, (...args: unknown[]) => void>();
  const webContents = {
    ipc: {
      on: (channel: string, listener: (...args: unknown[]) => void) => {
        ipc.set(channel, listener);
      },
    },
    on: (name: string, listener: (...args: unknown[]) => void) => {
      listeners.set(name, listener);
    },
  };
  // A stand-in with only the two ways the binder listens, not a WebContents.
  bindAppWindowChords(webContents as unknown as WebContents);
  return {
    focusCodeEditor: (focused: boolean) => {
      ipc.get(CODE_EDITOR_FOCUS_CHANNEL)?.({}, focused);
    },
    navigate: () => {
      listeners.get("did-navigate")?.();
    },
    /** The command a press ran, or null when it went on to the page. */
    press: (input: Press) => {
      publish.mockClear();
      const event = { preventDefault: vi.fn() };
      listeners.get("before-input-event")?.(event, {
        ...input,
        type: "keyDown",
      });
      const ran = commandOf(publish.mock.calls[0]?.[1]);
      expect(event.preventDefault).toHaveBeenCalledTimes(ran === null ? 0 : 1);
      return ran;
    },
    /** What a key held down sends after its first press: what it ran, and whether the page was kept from it. */
    repeat: (input: Press) => {
      publish.mockClear();
      const event = { preventDefault: vi.fn() };
      listeners.get("before-input-event")?.(event, {
        ...input,
        isAutoRepeat: true,
        type: "keyDown",
      });
      return {
        isKeptFromPage: event.preventDefault.mock.calls.length > 0,
        ran: commandOf(publish.mock.calls[0]?.[1]),
      };
    },
  };
}

function press(key: string, code: string, ...held: (keyof Press)[]): Press {
  return {
    alt: held.includes("alt"),
    code,
    control: held.includes("control"),
    key,
    meta: held.includes("meta"),
    shift: held.includes("shift"),
  };
}

describe("a window chord that is also a code editor's key", () => {
  it.each([
    {
      back: press("ArrowLeft", "ArrowLeft", "alt"),
      nextChat: press("ArrowDown", "ArrowDown", "alt", "shift"),
      newTab: press("t", "KeyT", "control"),
      platform: "win32",
    },
    {
      back: press("ArrowLeft", "ArrowLeft", "alt"),
      nextChat: press("ArrowDown", "ArrowDown", "alt", "shift"),
      newTab: press("t", "KeyT", "control"),
      platform: "linux",
    },
    {
      back: press("[", "BracketLeft", "meta"),
      nextChat: press("ArrowDown", "ArrowDown", "alt", "meta"),
      newTab: press("t", "KeyT", "meta"),
      platform: "darwin",
    },
  ] as const)(
    "goes on to a focused code editor on $platform, and only then",
    async ({ back, newTab, nextChat, platform }) => {
      const window = await windowOn(platform);
      expect(window.press(back)).toBe("back");
      expect(window.press(nextChat)).toBe("nextChat");

      window.focusCodeEditor(true);
      expect(window.press(back)).toBeNull();
      expect(window.press(nextChat)).toBeNull();
      // A chord the editor has no key for stays the window's.
      expect(window.press(newTab)).toBe("newTab");

      window.focusCodeEditor(false);
      expect(window.press(back)).toBe("back");

      // A page loaded afresh has no editor holding the keyboard.
      window.focusCodeEditor(true);
      window.navigate();
      expect(window.press(nextChat)).toBe("nextChat");
    },
  );
});

describe("Hard Reload", () => {
  // From the menu alone it would work in development only: a release cancels
  // the key first (`watchWindowShortcuts`).
  it.each([
    ["darwin", press("r", "KeyR", "meta", "shift")],
    ["win32", press("R", "KeyR", "control", "shift")],
  ] as const)(
    "is answered ahead of the page on %s",
    async (platform, chord) => {
      const window = await windowOn(platform);
      expect(window.press(chord)).toBe("hardReload");
    },
  );
});

describe("Close Tab held down", () => {
  // The window decides how far a held key goes (`useWindowCommands`).
  it.each([
    ["darwin", press("w", "KeyW", "meta")],
    ["win32", press("w", "KeyW", "control")],
    ["linux", press("w", "KeyW", "control")],
  ] as const)("says it is held on %s", async (platform, chord) => {
    const window = await windowOn(platform);
    expect(window.press(chord)).toBe("closeTab");
    expect(window.repeat(chord)).toEqual({
      isKeptFromPage: true,
      ran: { type: "closeTabHeld" },
    });
    // Other chords still repeat as the system repeats them.
    expect(window.repeat(press("Tab", "Tab", "control")).ran).toBe("nextTab");
  });
});

describe("Info", () => {
  // Taken ahead of the page, ⌘I would stop being italic in every editor.
  it.each([
    ["darwin", press("i", "KeyI", "meta")],
    ["win32", press("Enter", "Enter", "alt")],
    ["linux", press("Enter", "Enter", "alt")],
  ] as const)("is left to the page first on %s", async (platform, chord) => {
    const window = await windowOn(platform);
    expect(window.press(chord)).toBeNull();
  });

  it.each([
    ["darwin", "Info", "CmdOrCtrl+I"],
    ["win32", "Properties", "Alt+Enter"],
    ["linux", "Properties", "Alt+Enter"],
  ] as const)(
    "is the File menu's row on %s, under the system's name and key",
    async (platform, label, accelerator) => {
      Object.defineProperty(process, "platform", { value: platform });
      vi.resetModules();
      const { createAppWindowMenu } = await import("./app-window");
      const file = createAppWindowMenu(NO_WINDOW_ACTIONS).find(
        (menu) => menu.label === "File",
      );
      const row = (Array.isArray(file?.submenu) ? file.submenu : []).find(
        (item) => item.label === label,
      );
      expect(row?.accelerator).toBe(accelerator);
      publish.mockClear();
      const click = row?.click as
        | ((item: unknown, window: unknown, event: unknown) => void)
        | undefined;
      inFront.window = { isDestroyed: () => false, webContents: { id: 7 } };
      click?.({}, {}, {});
      expect(publish).toHaveBeenCalledWith("window.command", {
        command: "fileInfo",
        webContentsId: 7,
      });
    },
  );
});

describe("the items acting on the tab up", () => {
  it("are gray where the side with the keyboard has nothing to act on", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const { isMenuItemAnswered, noteCommandsAnswered } =
      await import("./surface-answers");
    const window = { isDestroyed: () => false, webContents: { id: 9 } };
    const grayed = () =>
      createAppWindowMenu({
        ...NO_WINDOW_ACTIONS,
        isAnswered: (id) => isMenuItemAnswered(window, id),
        // Every action offered, so only the rows the surfaces answer gray.
        offered: new Map(MENU_ACTION_IDS.map((id) => [id, id])),
        recentlyClosed: [{ id: "closed-1", label: "Help desk pricing" }],
      })
        .flatMap(submenuRows)
        .filter((item) => item.enabled === false && item.visible !== false)
        .map((item) => item.label)
        // Gray by what the windows offer, not by the tab up.
        .filter((label) => label !== "Reopen Closed Window");
    // Nothing said yet: every item stays enabled.
    expect(grayed()).toEqual([]);
    // A chat: its composer's model and dictation, find, find again, reload
    // and its bookmark.
    noteCommandsAnswered(9, [
      "bookmarkTab",
      "chooseModel",
      "dictate",
      "findAgain",
      "findInPage",
      "reloadPage",
      "zoom",
    ]);
    // Share… is the Mac's share menu, and drawn only there.
    const share = process.platform === "darwin" ? ["Share…"] : [];
    // Info is Properties on Windows and Linux.
    const info = process.platform === "darwin" ? "Info" : "Properties";
    expect(grayed().toSorted()).toEqual(
      [
        "Hard Reload",
        info,
        "Print…",
        "Save Page As…",
        ...share,
        "View Page Source",
      ].toSorted(),
    );
    // A page: print, save, share and its source too.
    noteCommandsAnswered(9, [
      "bookmarkTab",
      "findAgain",
      "findInPage",
      "printPage",
      "reloadPage",
      "savePage",
      "zoom",
    ]);
    expect(grayed().toSorted()).toEqual(
      ["Choose Model", "Dictate", info].toSorted(),
    );
    // A new tab: nothing but the app's zoom.
    noteCommandsAnswered(9, ["zoom"]);
    expect(grayed().toSorted()).toEqual(
      [
        "Bookmark This Tab…",
        "Choose Model",
        "Dictate",
        "Find",
        "Find Next",
        "Find Previous",
        "Hard Reload",
        info,
        "Print…",
        "Reload Page",
        "Save Page As…",
        ...share,
        "View Page Source",
      ].toSorted(),
    );
  });
});

describe("a row running the command menu's action", () => {
  it("is gray until the window offers it, takes the window's name where that changes, and sends its id", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const rows = (offered: [MenuActionId, string][]) =>
      createAppWindowMenu({ ...NO_WINDOW_ACTIONS, offered: new Map(offered) })
        .flatMap(submenuRows)
        .filter((item) => item.click !== undefined);
    const row = (offered: [MenuActionId, string][], label: string) =>
      rows(offered).find((item) => item.label === label);

    expect(row([], "Pin Tab Group")?.enabled).toBe(false);
    // Unpin is the window's word for a pinned group; Rename keeps the menu's own.
    const offered: [MenuActionId, string][] = [
      ["pin-tab-group", "Unpin Tab Group"],
      ["rename", "Rename"],
    ];
    expect(row(offered, "Unpin Tab Group")?.enabled).toBeUndefined();
    const rename = row(offered, "Rename Chat…");
    expect(rename?.enabled).toBeUndefined();

    const focus = vi.fn<() => void>();
    inFront.window = {
      isDestroyed: () => false,
      webContents: { focus, id: 7 },
    };
    publish.mockClear();
    (rename?.click as ((...args: unknown[]) => void) | undefined)?.({}, {}, {});
    expect(focus).toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith("window.command", {
      command: { id: "rename", type: "menuAction" },
      webContentsId: 7,
    });
  });
});

describe("the Chat menu's Mark as Unread", () => {
  it("has its chord, says Mark as Read for an unread chat, and is gray with no chat in front", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const row = (offered: [MenuActionId, string][]) =>
      createAppWindowMenu({ ...NO_WINDOW_ACTIONS, offered: new Map(offered) })
        .flatMap(submenuRows)
        .find((item) => item.label?.startsWith("Mark as"));
    const accelerator =
      process.platform === "darwin" ? "Shift+CmdOrCtrl+U" : "Alt+Shift+U";
    expect(row([])).toMatchObject({
      accelerator,
      enabled: false,
      label: "Mark as Unread",
    });
    const unread = row([["mark-unread", "Mark as Read"]]);
    expect(unread).toMatchObject({ accelerator, label: "Mark as Read" });
    expect(unread?.enabled).toBeUndefined();
  });
});

describe("the View and History rows the window names", () => {
  it("say what the sidebar and side panel rows will do, and reopen a closed entry by its id", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const reopenEntry = vi.fn<(id: string) => void>();
    const menus = createAppWindowMenu({
      ...NO_WINDOW_ACTIONS,
      offered: new Map<MenuActionId, string>([
        ["toggle-side-panel", "Hide Side Panel"],
        ["toggle-sidebar", "Hide Sidebar"],
      ]),
      recentlyClosed: [{ id: "closed-1", label: "Help desk pricing" }],
      reopenEntry,
    });
    const labels = menus.flatMap(submenuRows).map((item) => item.label);
    expect(labels).toContain("Hide Sidebar");
    expect(labels).toContain("Hide Side Panel");
    // A window that has said nothing names neither as hiding.
    const silent = createAppWindowMenu(NO_WINDOW_ACTIONS)
      .flatMap(submenuRows)
      .map((item) => item.label);
    expect(silent).toContain("Show Sidebar");

    const closed = menus
      .flatMap(submenuRows)
      .find((item) => item.label === "Help desk pricing");
    (closed?.click as ((...args: unknown[]) => void) | undefined)?.({}, {}, {});
    expect(reopenEntry).toHaveBeenCalledWith("closed-1");
  });
});

describe("Hide Bookmarks Bar", () => {
  it("records the bar hidden as the setting Settings changes", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const row = createAppWindowMenu(NO_WINDOW_ACTIONS)
      .flatMap(submenuRows)
      .find((item) => item.label === "Hide Bookmarks Bar");
    (row?.click as ((...args: unknown[]) => void) | undefined)?.({}, {}, {});
    await vi.dynamicImportSettled();
    expect(recordPersonAction.mock.calls).toEqual([
      [{ kind: "setting", name: "Show bookmarks bar", value: "Off" }],
    ]);
  });
});

describe("a window chord from the menu", () => {
  it("does nothing with no window focused, as with the window held off screen", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const closeTab = createAppWindowMenu(NO_WINDOW_ACTIONS)
      .flatMap((menu) => (Array.isArray(menu.submenu) ? menu.submenu : []))
      .find((item) => item.label === "Close Tab");
    // Electron types the click's arguments as real menu items and windows;
    // stand-ins are enough to tell focused from not.
    const click = closeTab?.click as
      | ((item: unknown, window: unknown, event: unknown) => void)
      | undefined;
    expect(click).toBeDefined();

    publish.mockClear();
    inFront.window = null;
    click?.({}, undefined, {});
    expect(publish).not.toHaveBeenCalled();

    inFront.window = { isDestroyed: () => false, webContents: { id: 7 } };
    click?.({}, {}, {});
    expect(publish).toHaveBeenCalledWith("window.command", {
      command: "closeTab",
      webContentsId: 7,
    });
  });

  it("opens a window for New Tab Group, New Tab and Reopen Closed Tab with none focused, as a browser does", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const opened: string[] = [];
    const rows = (canReopenClosed: boolean) =>
      createAppWindowMenu({
        ...NO_WINDOW_ACTIONS,
        canReopenClosed,
        openNew: () => opened.push("window"),
        openNewWithChat: () => opened.push("window with a tab group"),
        reopenClosed: () => opened.push("newest close"),
        reopenClosedWindow: () => opened.push("window closed last"),
      }).flatMap((menu) => (Array.isArray(menu.submenu) ? menu.submenu : []));
    const choose = (canReopenClosed: boolean, label: string) => {
      const click = rows(canReopenClosed).find(
        (item) => item.label === label && item.visible !== false,
      )?.click as
        | ((item: unknown, window: unknown, event: unknown) => void)
        | undefined;
      click?.({}, undefined, {});
    };

    inFront.window = null;
    publish.mockClear();
    choose(true, "New Tab Group");
    choose(true, "New Tab");
    choose(true, "Reopen Closed Tab");
    choose(false, "Reopen Closed Tab");
    choose(true, "Close Tab");
    choose(true, "Reopen Closed Window");
    expect(opened).toEqual([
      "window with a tab group",
      "window",
      "newest close",
      "window closed last",
    ]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("lists New Scheduled Chat… under New Tab Group only while scheduled chats are on", async () => {
    vi.resetModules();
    const { createAppWindowMenu } = await import("./app-window");
    const opened: string[] = [];
    const fileRows = (hasScheduledChats: boolean) =>
      createAppWindowMenu({
        ...NO_WINDOW_ACTIONS,
        hasScheduledChats,
        openNewScheduledChat: () => opened.push("scheduled chat"),
      })
        .flatMap((menu) =>
          menu.label === "File" && Array.isArray(menu.submenu)
            ? menu.submenu
            : [],
        )
        .flatMap((item) => (item.visible === false ? [] : [item.label]));

    expect(fileRows(true).slice(0, 2)).toEqual([
      "New Tab Group",
      "New Scheduled Chat…",
    ]);
    expect(fileRows(false)).not.toContain("New Scheduled Chat…");
    const click = createAppWindowMenu({
      ...NO_WINDOW_ACTIONS,
      hasScheduledChats: true,
      openNewScheduledChat: () => opened.push("scheduled chat"),
    })
      .flatMap((menu) => (Array.isArray(menu.submenu) ? menu.submenu : []))
      .find((item) => item.label === "New Scheduled Chat…")?.click as
      | ((item: unknown, window: unknown, event: unknown) => void)
      | undefined;
    click?.({}, undefined, {});
    expect(opened).toEqual(["scheduled chat"]);
  });
});

describe("a tab chord sent to a page", () => {
  it.each([
    [
      "Cmd+Shift+[",
      press("{", "BracketLeft", "meta", "shift"),
      false,
      "previousTab",
    ],
    [
      "Cmd+Shift+]",
      press("}", "BracketRight", "meta", "shift"),
      false,
      "nextTab",
    ],
    ["Ctrl+Tab", press("Tab", "Tab", "control"), false, "nextTab"],
    [
      "Ctrl+Tab in full screen",
      press("Tab", "Tab", "control"),
      true,
      "nextTab",
    ],
    ["Cmd+W", press("w", "KeyW", "meta"), false, "closeTab"],
    ["Cmd+T", press("t", "KeyT", "meta"), false, "newTab"],
    ["Cmd+N", press("n", "KeyN", "meta"), false, "newChat"],
    ["Cmd+Shift+T", press("T", "KeyT", "meta", "shift"), false, "reopenTab"],
    [
      "Cmd+W in full screen, the page's first",
      press("w", "KeyW", "meta"),
      true,
      null,
    ],
    [
      "Ctrl+2",
      press("2", "Digit2", "control"),
      false,
      { index: 2, type: "selectGroup" },
    ],
    [
      "Option+Cmd+Down",
      press("ArrowDown", "ArrowDown", "alt", "meta"),
      false,
      "nextChat",
    ],
    [
      "Option+Cmd+Left",
      press("ArrowLeft", "ArrowLeft", "alt", "meta"),
      false,
      "focusLeftSide",
    ],
    ["Option+Cmd+W", press("w", "KeyW", "alt", "meta"), false, "closeSplit"],
    [
      "Ctrl+2 in full screen, the page's first",
      press("2", "Digit2", "control"),
      true,
      null,
    ],
    ["Cmd+,", press(",", "Comma", "meta"), false, "openSettings"],
    [
      "Cmd+, in full screen, the page's first",
      press(",", "Comma", "meta"),
      true,
      null,
    ],
    ["Cmd+B, not a tab chord", press("b", "KeyB", "meta"), false, null],
    [
      "Shift+Cmd+R, a Developer chord, the page's first",
      press("R", "KeyR", "meta", "shift"),
      false,
      null,
    ],
  ])("%s", async (_name, input, pageFullScreen, ran) => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.resetModules();
    const { runGuestChordAheadOfPage } = await import("./app-window");
    const { BrowserWindow } = await import("electron");
    publish.mockClear();
    // The mock's stand-in, with only what a command to the window reads.
    const window = new BrowserWindow();
    const taken = runGuestChordAheadOfPage(
      window,
      { ...input, type: "keyDown" } as Input,
      { pageFullScreen },
    );
    expect(commandOf(publish.mock.calls[0]?.[1])).toEqual(ran);
    expect(taken !== undefined).toBe(ran !== null);
  });

  it("says a Cmd+W is held", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.resetModules();
    const { runGuestChordAheadOfPage } = await import("./app-window");
    publish.mockClear();
    const window = {
      isDestroyed: () => false,
      webContents: { id: 1 },
    } as unknown as Parameters<typeof runGuestChordAheadOfPage>[0];
    const taken = runGuestChordAheadOfPage(
      window,
      {
        ...press("w", "KeyW", "meta"),
        isAutoRepeat: true,
        type: "keyDown",
      } as Input,
      { pageFullScreen: false },
    );
    expect(taken?.label).toBe("Close Tab");
    expect(commandOf(publish.mock.calls[0]?.[1])).toEqual({
      type: "closeTabHeld",
    });
  });

  it.each([
    ["Cmd+N", press("n", "KeyN", "meta"), true],
    ["Cmd+W", press("w", "KeyW", "meta"), false],
  ])(
    "says whether %s hands the keyboard to the window",
    async (_name, input, hands) => {
      Object.defineProperty(process, "platform", { value: "darwin" });
      vi.resetModules();
      const { runGuestChordAheadOfPage } = await import("./app-window");
      const { BrowserWindow } = await import("electron");
      expect(
        runGuestChordAheadOfPage(
          new BrowserWindow(),
          { ...input, type: "keyDown" } as Input,
          { pageFullScreen: false },
        )?.handsKeyboardToWindow,
      ).toBe(hands);
    },
  );

  it.each([
    [
      "Shift+Cmd+N opens a window",
      press("N", "KeyN", "meta", "shift"),
      false,
      "New Window",
    ],
    [
      "Ctrl+Shift+Cmd+W closes the window",
      press("W", "KeyW", "control", "meta", "shift"),
      false,
      "Close Window",
    ],
    ["Cmd+Q quits", press("q", "KeyQ", "meta"), false, "Quit"],
    ["Cmd+Q quits from full screen", press("q", "KeyQ", "meta"), true, "Quit"],
  ])("%s", async (_name, input, pageFullScreen, label) => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.resetModules();
    const { createAppWindowMenu, runGuestChordAheadOfPage } =
      await import("./app-window");
    const openNew = vi.fn<() => void>();
    createAppWindowMenu({
      canMerge: false,
      canReopenClosed: false,
      hasScheduledChats: false,
      isAnswered: () => true,
      mergeAll: () => {},
      offered: new Map(),
      openHelp: () => {},
      openWindows: [],
      openNew,
      openNewWithChat: () => {},
      openNewScheduledChat: () => {},
      reopenClosed: () => {},
      reopenEntry: () => {},
      recentlyClosed: [],
      reopenClosedWindow: () => {},
    });
    quit.mockClear();
    const close = vi.fn<() => void>();
    const window = {
      close,
      isDestroyed: () => false,
      webContents: { id: 1 },
    } as unknown as Parameters<typeof runGuestChordAheadOfPage>[0];
    expect(
      runGuestChordAheadOfPage(window, { ...input, type: "keyDown" } as Input, {
        pageFullScreen,
      })?.label,
    ).toBe(label);
    expect({
      closed: close.mock.calls.length,
      opened: openNew.mock.calls.length,
      quit: quit.mock.calls.length,
    }).toEqual({
      closed: label === "Close Window" ? 1 : 0,
      opened: label === "New Window" ? 1 : 0,
      quit: label === "Quit" ? 1 : 0,
    });
  });
});
