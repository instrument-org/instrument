import { commandWindow } from "@/electron-main/windows/window-command";
import { hostOfGuest } from "@/electron-main/browser-view/guest-registry";
import { matchesAccelerator } from "@/electron-main/menus/match-accelerator";
import { PAGE_CHORD_TAKEN_CHANNEL } from "@/shared/browser-guest-channels";
import { resolveAccelerator } from "@/shared/shortcuts";
import { PRESS_AGAIN_MS, WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { BrowserWindow, type Input, ipcMain, type WebContents } from "electron";

/**
 * The Command Menu's chord pressed in a page, which many sites have a menu of
 * their own on. The page gets it first. One the page leaves comes back
 * through the app menu, which opens the Command Menu. One the page takes puts
 * up a line saying to press it again, and the next press within
 * `PRESS_AGAIN_MS` opens the Command Menu. That press goes to the page too,
 * since most sites close their menu on it.
 */

const IS_MAC = process.platform === "darwin";
const ACCELERATOR = resolveAccelerator(
  WINDOW_SHORTCUTS.commandMenu.accelerator,
  { isMac: IS_MAC },
);

/** How long a press the page left takes, at most, to come back through the app menu. */
const LEFT_BY_PAGE_MS = 1000;

/** The keys that only modify another, which the chord's second press starts with. */
const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);

interface Offer {
  at: number;
  code: string;
  guest: WebContents;
  /** Holds the keys typed in the page from here on for the window. */
  holdKeys: () => void;
  isHintUp: boolean;
}

/** The last press each window's page was offered, until another key or the menu opening ends it. */
const offers = new WeakMap<BrowserWindow, Offer>();
/** When a second press last opened each window's menu. */
const openedAgainAt = new WeakMap<BrowserWindow, number>();

function endOffer(window: BrowserWindow) {
  if (offers.get(window)?.isHintUp) {
    commandWindow(window, { isShown: false, type: "commandMenuHint" });
  }
  offers.delete(window);
}

/**
 * Notes a key of the person's reaching a page, which the page gets whatever
 * comes of it. True when it was the chord's second press, which opened the
 * Command Menu.
 */
export function noteCommandMenuKey(
  window: BrowserWindow,
  guest: WebContents,
  input: Input,
  { holdKeys }: { holdKeys: () => void },
): boolean {
  if (input.type !== "keyDown" || MODIFIER_KEYS.has(input.key)) {
    return false;
  }
  if (!matchesAccelerator(input, ACCELERATOR, { isMac: IS_MAC })) {
    endOffer(window);
    return false;
  }
  if (input.isAutoRepeat) {
    return false;
  }
  const last = offers.get(window);
  if (last?.guest === guest && Date.now() - last.at < PRESS_AGAIN_MS) {
    endOffer(window);
    openedAgainAt.set(window, Date.now());
    holdKeys();
    commandWindow(window, "commandMenu");
    return true;
  }
  offers.set(window, {
    at: Date.now(),
    code: input.code,
    guest,
    holdKeys,
    isHintUp: false,
  });
  return false;
}

/**
 * The chord arriving at the app menu. False when it is a second press the
 * page left alone, whose menu is open: opening it again would close it. A
 * first press the page left has the keys typed after it held for the window.
 */
export function commandMenuChordOpensMenu(window: BrowserWindow): boolean {
  if (Date.now() - (openedAgainAt.get(window) ?? 0) < LEFT_BY_PAGE_MS) {
    openedAgainAt.delete(window);
    return false;
  }
  const last = offers.get(window);
  if (last && Date.now() - last.at < LEFT_BY_PAGE_MS) {
    last.holdKeys();
  }
  endOffer(window);
  return true;
}

/** Puts up the line about pressing again once the page says it took the chord. */
export function listenForCommandMenuTaken() {
  ipcMain.on(PAGE_CHORD_TAKEN_CHANNEL, (event, code: unknown) => {
    const guest = event.sender;
    const host = hostOfGuest(guest);
    const window = host ? BrowserWindow.fromWebContents(host) : null;
    const last = window ? offers.get(window) : undefined;
    if (
      !window ||
      !last ||
      last.guest !== guest ||
      last.code !== code ||
      event.senderFrame?.frameTreeNodeId !== guest.mainFrame.frameTreeNodeId ||
      Date.now() - last.at > LEFT_BY_PAGE_MS
    ) {
      return;
    }
    last.isHintUp = true;
    commandWindow(window, { isShown: true, type: "commandMenuHint" });
  });
}
