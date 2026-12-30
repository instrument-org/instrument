import { PAGE_CHORD_TAKEN_CHANNEL } from "@/shared/browser-guest-channels";
import { PRESS_AGAIN_MS } from "@/shared/window-shortcuts";
import { type BrowserWindow, type Input, type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { front, heard, sent } = vi.hoisted(() => ({
  front: { window: undefined as unknown },
  heard: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  sent: [] as string[],
}));

vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => front.window },
  webContents: { fromId: () => ({ isDestroyed: () => false }) },
  ipcMain: {
    on: (channel: string, listener: (event: unknown) => void) => {
      heard.set(channel, listener);
    },
  },
}));
vi.mock("@/electron-main/windows/window-command", () => ({
  commandWindow: (
    _window: unknown,
    command: string | { isShown: boolean; type: string },
  ) => {
    sent.push(
      typeof command === "string"
        ? command
        : `hint ${command.isShown ? "up" : "down"}`,
    );
  },
}));

import {
  commandMenuChordOpensMenu,
  listenForCommandMenuTaken,
  noteCommandMenuKey,
} from "./command-menu-in-page";
import { guests } from "./guest-registry";

const isMac = process.platform === "darwin";
const MAIN_FRAME = 1;
const newPage = () =>
  ({
    hostWebContents: { isDestroyed: () => false },
    mainFrame: { frameTreeNodeId: MAIN_FRAME },
  }) as unknown as WebContents; // a stand-in for the fields read

describe("the command menu's chord in a page", () => {
  let window: BrowserWindow;
  let guest: WebContents;
  const holdKeys = vi.fn();
  const press = (
    key: string,
    { inPage = guest, isAutoRepeat = false, isChord = false } = {},
  ) =>
    noteCommandMenuKey(
      window,
      inPage,
      {
        alt: false,
        code: `Key${key.toUpperCase()}`,
        control: isChord && !isMac,
        isAutoRepeat,
        key,
        meta: isChord && isMac,
        shift: false,
        type: "keyDown",
      } as Input, // the fields a chord is matched on
      { holdKeys },
    );
  const chord = (options = {}) => press("k", { isChord: true, ...options });
  const pageTakes = (code = "KeyK", frameTreeNodeId = MAIN_FRAME) => {
    heard.get(PAGE_CHORD_TAKEN_CHANNEL)?.(
      { sender: guest, senderFrame: { frameTreeNodeId } },
      code,
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    holdKeys.mockClear();
    window = {} as BrowserWindow; // only a key here
    front.window = window;
    guest = newPage();
    listenForCommandMenuTaken();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says to press again once the page takes it, and opens the menu on the next press", () => {
    expect(chord()).toBe(false);
    expect(sent).toEqual([]);
    pageTakes();
    expect(sent).toEqual(["hint up"]);

    press("Meta");
    expect(chord()).toBe(true);
    expect(sent).toEqual(["hint up", "hint down", "commandMenu"]);
    expect(holdKeys).toHaveBeenCalledTimes(1);
    // The page left the second press, which comes back through the app menu.
    expect(commandMenuChordOpensMenu(window)).toBe(false);
  });

  it("says to press again in a page's popup, which no `<webview>` hosts", () => {
    guest = Object.assign(new EventEmitter(), {
      hostWebContents: null,
      id: 9,
      mainFrame: { frameTreeNodeId: MAIN_FRAME },
    }) as unknown as WebContents;
    guests.track(guest, "popup").entry = { hostId: 7 } as never;
    chord();
    pageTakes();
    expect(sent).toEqual(["hint up"]);
  });

  it("opens the menu on a press the page left, holding the keys typed after it", () => {
    chord();
    expect(commandMenuChordOpensMenu(window)).toBe(true);
    expect(holdKeys).toHaveBeenCalledTimes(1);
    // Pressed again in the page before the window has the keyboard.
    expect(chord()).toBe(false);
  });

  it("starts over after another key, which the site's own menu gets", () => {
    chord();
    pageTakes();
    press("a");
    expect(sent).toEqual(["hint up", "hint down"]);
    expect(chord()).toBe(false);
  });

  it("starts over once the time to press again is up", () => {
    chord();
    vi.advanceTimersByTime(PRESS_AGAIN_MS);
    expect(chord()).toBe(false);
  });

  it("starts over in another page", () => {
    chord();
    expect(chord({ inPage: newPage() })).toBe(false);
  });

  it("does not count a held key as pressing again", () => {
    chord();
    expect(chord({ isAutoRepeat: true })).toBe(false);
    expect(sent).toEqual([]);
  });

  it("says nothing for another chord the page took, or on a frame's word", () => {
    chord();
    pageTakes("KeyB");
    pageTakes("KeyK", 2);
    expect(sent).toEqual([]);
  });
});
