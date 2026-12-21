import { PAGE_CHORD_UNUSED_CHANNEL } from "@/shared/browser-guest-channels";
import { type BrowserWindow, type Input, type WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { heard, ran } = vi.hoisted(() => ({
  heard: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  ran: [] as string[],
}));

vi.mock("electron", () => ({
  ipcMain: {
    on: (channel: string, listener: (event: unknown) => void) => {
      heard.set(channel, listener);
    },
  },
}));
vi.mock("./log", () => ({ log: { info: vi.fn() } }));
// ⌘B as the one chord offered to the page first and the window after.
vi.mock("@/electron-main/menus/app-window", () => ({
  pageThenAppChord: (input: Input) =>
    input.meta && input.key === "b"
      ? {
          label: "Toggle Sidebar",
          run: () => {
            ran.push("Toggle Sidebar");
          },
        }
      : undefined,
}));

import {
  listenForUnusedPageChords,
  offerChordToPage,
} from "./unused-page-chords";

const MAIN_FRAME = 1;

function guestWithFocusIn(frameTreeNodeId: number) {
  return {
    focusedFrame: { frameTreeNodeId },
    mainFrame: { frameTreeNodeId: MAIN_FRAME },
  } as unknown as WebContents; // a stand-in for the few fields read
}

const window = { isDestroyed: () => false } as unknown as BrowserWindow; // a stand-in for the field read

function press(guest: WebContents, key: string, code: string) {
  offerChordToPage(
    guest,
    window,
    { code, key, meta: true, type: "keyDown" } as Input, // the fields a chord is matched on
    { pageFullScreen: false },
  );
}

function pageSaysUnused(
  guest: WebContents,
  code: string,
  fromFrame = MAIN_FRAME,
) {
  heard.get(PAGE_CHORD_UNUSED_CHANNEL)?.(
    { sender: guest, senderFrame: { frameTreeNodeId: fromFrame } },
    code,
  );
}

describe("a chord a page left unused", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    ran.length = 0;
    listenForUnusedPageChords();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs the window's chord when the page says it had no use for it", () => {
    const guest = guestWithFocusIn(MAIN_FRAME);
    press(guest, "b", "KeyB");
    vi.advanceTimersByTime(100);
    pageSaysUnused(guest, "KeyB");
    pageSaysUnused(guest, "KeyB");
    expect(ran).toEqual(["Toggle Sidebar"]);
  });

  it("runs nothing for a key pressed after it", () => {
    const guest = guestWithFocusIn(MAIN_FRAME);
    press(guest, "b", "KeyB");
    press(guest, "k", "KeyK");
    pageSaysUnused(guest, "KeyB");
    expect(ran).toEqual([]);
  });

  it("runs nothing on the page's word about the key before it", () => {
    const guest = guestWithFocusIn(MAIN_FRAME);
    press(guest, "j", "KeyJ");
    press(guest, "b", "KeyB");
    pageSaysUnused(guest, "KeyJ");
    expect(ran).toEqual([]);
  });

  it("runs nothing when the page says so too late", () => {
    const guest = guestWithFocusIn(MAIN_FRAME);
    press(guest, "b", "KeyB");
    vi.advanceTimersByTime(1001);
    pageSaysUnused(guest, "KeyB");
    expect(ran).toEqual([]);
  });

  it("leaves the chord to a frame below the page that has the keyboard", () => {
    const guest = guestWithFocusIn(2);
    press(guest, "b", "KeyB");
    pageSaysUnused(guest, "KeyB");
    expect(ran).toEqual([]);
  });

  it("takes no word from a frame below the page", () => {
    const guest = guestWithFocusIn(MAIN_FRAME);
    press(guest, "b", "KeyB");
    pageSaysUnused(guest, "KeyB", 2);
    expect(ran).toEqual([]);
  });
});
