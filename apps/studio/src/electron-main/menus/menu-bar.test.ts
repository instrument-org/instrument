import { type BrowserWindow, type Input, type Menu } from "electron";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  appMenu: undefined as Menu | undefined,
  blur: () => {},
  focused: null as unknown,
  windowPage: null as unknown,
}));
const commandWindow = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({
  app: {
    on: (_event: string, listener: () => void) => {
      native.blur = listener;
    },
  },
  Menu: { getApplicationMenu: () => native.appMenu },
  webContents: {
    fromId: () => native.windowPage,
    getFocusedWebContents: () => native.focused,
  },
}));
vi.mock("@/electron-main/windows/window-command", () => ({ commandWindow }));

const { menuBarRowsOf, noteDrawsMenuBar, pressMenuBarKey, pressMenuBarRow } =
  await import("./menu-bar");
const { guests } = await import("@/electron-main/browser-view/guest-registry");

/** A built menu's items as Electron gives them, as far as the rows read. */
function menu(items: Record<string, unknown>[]): Menu {
  // Only the fields `menuBarRowsOf` reads; a real `Menu` needs Electron.
  return {
    items: items.map((item, index) => ({
      accelerator: undefined,
      checked: false,
      commandId: index + 1,
      enabled: true,
      label: "",
      submenu: undefined,
      type: "normal",
      visible: true,
      ...item,
    })),
  } as unknown as Menu;
}

describe("the window's menu as rows for the bar a window draws", () => {
  it("leaves out hidden rows and the separators they strand, and keeps checks and submenus", () => {
    const rows = menuBarRowsOf(
      menu([
        {
          label: "&View",
          submenu: menu([
            { label: "Hide Sidebar", accelerator: "CmdOrCtrl+B" },
          ]),
        },
        { type: "separator" },
        { label: "Find Again", visible: false },
        { type: "separator" },
        { label: "Q3 hiring plan", type: "checkbox", checked: true },
        { label: "Merge All Windows", enabled: false },
        { type: "separator" },
      ]),
    );
    expect(
      rows.map((row) =>
        row.type === "separator"
          ? "---"
          : `${row.label} ${row.type}${row.checked ? " ✓" : ""}${row.enabled ? "" : " gray"}${row.accelerator ? ` ${row.accelerator}` : ""}${row.submenu ? ` [${row.submenu.length}]` : ""}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "&View submenu [1]",
        "---",
        "Q3 hiring plan checkbox ✓",
        "Merge All Windows normal gray",
      ]
    `);
  });
});

describe("Alt in a window that draws its own menu bar", () => {
  const window = { webContents: { id: 7 } } as unknown as BrowserWindow;
  const key = (
    type: "keyDown" | "keyUp",
    keyName: string,
    modifiers: Partial<Input> = {},
  ) =>
    pressMenuBarKey(window, 31, {
      alt: keyName === "Alt" || (modifiers.alt ?? false),
      control: false,
      isAutoRepeat: false,
      key: keyName,
      meta: false,
      shift: false,
      type,
      ...modifiers,
    } as Input);

  beforeEach(() => {
    commandWindow.mockClear();
    native.appMenu = menu([
      { label: "&File", commandId: 3 },
      { label: "Hi&story", commandId: 9 },
      { label: "&Window", commandId: 12 },
    ]);
  });

  it("opens the first menu, or closes the open one, on Alt pressed and let go alone", () => {
    const stop = noteDrawsMenuBar(7);
    key("keyDown", "Alt");
    key("keyUp", "Alt");
    stop();
    expect(commandWindow).toHaveBeenCalledExactlyOnceWith(window, {
      toggle: true,
      type: "openMenuBar",
    });
  });

  it("opens the menu whose access key follows Alt, and the Alt let go after it opens nothing", () => {
    const stop = noteDrawsMenuBar(7);
    key("keyDown", "Alt");
    const taken = key("keyDown", "s", { alt: true });
    key("keyUp", "Alt");
    stop();
    expect(taken).toBe(true);
    expect(commandWindow).toHaveBeenCalledExactlyOnceWith(window, {
      menu: 9,
      type: "openMenuBar",
    });
  });

  it("leaves Alt+Shift chords, a window switch, and a window with no bar of its own alone", () => {
    const stop = noteDrawsMenuBar(7);
    key("keyDown", "Alt");
    expect(key("keyDown", "W", { alt: true, shift: true })).toBe(false);
    key("keyUp", "Alt");
    key("keyDown", "Alt");
    native.blur();
    key("keyUp", "Alt");
    stop();
    key("keyDown", "Alt");
    key("keyUp", "Alt");
    expect(key("keyDown", "f", { alt: true })).toBe(false);
    expect(commandWindow).not.toHaveBeenCalled();
  });
});

it("runs an editing row on the popup in the window that has the keyboard", () => {
  const windowPage = { copy: vi.fn(), id: 7, isDestroyed: () => false };
  const popup = Object.assign(new EventEmitter(), { copy: vi.fn(), id: 9 });
  // The fields a record and a row read; a real `WebContents` needs Electron.
  guests.track(popup as unknown as Electron.WebContents, "popup").entry = {
    hostId: 7,
  } as never;
  native.windowPage = windowPage;
  native.focused = popup;
  native.appMenu = menu([{ commandId: 5, label: "Copy", role: "copy" }]);
  pressMenuBarRow(5, {
    webContents: windowPage,
  } as unknown as BrowserWindow);
  expect(popup.copy).toHaveBeenCalledOnce();
  expect(windowPage.copy).not.toHaveBeenCalled();
});
