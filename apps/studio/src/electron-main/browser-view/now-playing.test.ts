import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/schemas";
import { type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, said: unknown) => void>(),
  mediaChanged: [] as (() => void)[],
}));

vi.mock("electron", () => ({
  app: { on: vi.fn() },
  ipcMain: {
    on: (channel: string, heard: (event: unknown, said: unknown) => void) => {
      mocks.ipc.set(channel, heard);
    },
  },
  webFrameMain: { fromId: () => undefined },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: vi.fn(),
    subscribe: (_name: string, listener: () => void) => {
      mocks.mediaChanged.push(listener);
    },
  },
}));
vi.mock("./log", () => ({ log: { info: vi.fn() } }));

import { publisher } from "@/electron-main/rpc/publisher";
import {
  PAGE_PLAYER_CHANNEL,
  PAGE_PLAYER_CONTROL_CHANNEL,
} from "@/shared/browser-guest-channels";

import { type BrowserEntry } from "./entry";
import { guests } from "./guest-registry";
import {
  BETWEEN_SONGS_MS,
  closeNowPlaying,
  controlPlayer,
  listenForPlayers,
  pageShownChanged,
  readNowPlaying,
  watchPlayer,
} from "./now-playing";

let nextId = 900;
const open: EventEmitter[] = [];

/** A tab's page out of sight and heard, with one frame from another site. */
function guest() {
  const targetId: BrowserTargetId = browserTargetOf(StoreId.newTabId());
  const state = { crashed: false, muted: false };
  const frames = [1, 2].map((frameTreeNodeId) => ({
    frameTreeNodeId,
    send: vi.fn(),
  }));
  // Electron's WebContents is a Node EventEmitter.
  const contents = Object.assign(new EventEmitter(), {
    getTitle: () => "Mix | Radio",
    getURL: () => "https://radio.example.com/mix",
    id: nextId++,
    isAudioMuted: () => state.muted,
    isDestroyed: () => false,
    mainFrame: {
      get framesInSubtree() {
        if (state.crashed) {
          throw new Error(
            "Render frame was disposed before WebFrameMain could be accessed",
          );
        }
        return frames;
      },
      isDestroyed: () => state.crashed,
    },
  });
  open.push(contents);
  // Cast: only the members above are read.
  const record = guests.track(contents as unknown as WebContents, "webview");
  const entry = { shown: false, targetId };
  // Cast: only these two are read.
  record.entry = entry as BrowserEntry;
  watchPlayer(record);
  const says = (song: null | string, isPlaying = true, frame = 1) => {
    mocks.ipc.get(PAGE_PLAYER_CHANNEL)?.(
      { sender: contents, senderFrame: { frameTreeNodeId: frame } },
      song === null
        ? null
        : {
            artist: "",
            canGoBack: false,
            canGoOn: true,
            isPlaying,
            title: song,
          },
    );
  };
  const show = (shown: boolean) => {
    entry.shown = shown;
    pageShownChanged(record.contents, shown);
  };
  return { contents, frames, says, show, state, targetId };
}

describe("what plays out of sight", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listenForPlayers();
  });
  afterEach(() => {
    for (const contents of open.splice(0)) {
      contents.emit("destroyed");
    }
    vi.useRealTimers();
  });

  it("shows a page's song only while the page is out of sight", () => {
    const { says, show } = guest();
    says("Slow Weather");
    expect(readNowPlaying()?.title).toBe("Slow Weather");
    show(true);
    expect(readNowPlaying()).toBeNull();
    show(false);
    expect(readNowPlaying()?.title).toBe("Slow Weather");
  });

  it("names the page where it names no song", () => {
    guest().says("");
    expect(readNowPlaying()?.title).toBe("Mix | Radio");
  });

  it("shows nothing for a page that plays muted until it is unmuted", () => {
    const { says, state } = guest();
    state.muted = true;
    says("Demo");
    expect(readNowPlaying()).toBeNull();
    state.muted = false;
    mocks.mediaChanged.at(-1)?.();
    expect(readNowPlaying()?.title).toBe("Demo");
  });

  it("stays for a song paused out of sight, and not for one paused before the person left", () => {
    const { says, show } = guest();
    says("Slow Weather");
    says("Slow Weather", false);
    expect(readNowPlaying()).toMatchObject({ isPlaying: false });
    show(true);
    show(false);
    expect(readNowPlaying()).toBeNull();

    show(true);
    says("Slow Weather");
    says("Slow Weather", false);
    show(false);
    expect(readNowPlaying()).toBeNull();
  });

  it("shows the page that started last, a song change in the other left out of it", () => {
    const first = guest();
    const second = guest();
    first.says("First");
    vi.advanceTimersByTime(1000);
    second.says("Second");
    first.says("First", false);
    vi.advanceTimersByTime(BETWEEN_SONGS_MS - 1);
    first.says("First, next song");
    expect(readNowPlaying()?.title).toBe("Second");

    first.says("First, next song", false);
    vi.advanceTimersByTime(BETWEEN_SONGS_MS + 1);
    first.says("First, again");
    expect(readNowPlaying()?.title).toBe("First, again");
  });

  it("stays closed through a song change, and comes back when the page starts again", () => {
    const { says, targetId } = guest();
    says("One");
    closeNowPlaying(targetId);
    says("One", false);
    vi.advanceTimersByTime(500);
    says("Two");
    expect(readNowPlaying()).toBeNull();
    says("Two", false);
    vi.advanceTimersByTime(BETWEEN_SONGS_MS + 1);
    says("Two");
    expect(readNowPlaying()?.title).toBe("Two");
  });

  it("sends a press to the frame that plays", () => {
    const { frames, says, targetId } = guest();
    says("Page", false, 1);
    says("Embedded", true, 2);
    controlPlayer(targetId, "pause");
    expect(frames[1]?.send).toHaveBeenCalledWith(
      PAGE_PLAYER_CONTROL_CHANNEL,
      "pause",
    );
    expect(frames[0]?.send).not.toHaveBeenCalled();
  });

  it("goes when the page removes the frame that plays", () => {
    const { contents, frames, says } = guest();
    says("Embedded", true, 2);
    vi.mocked(publisher.publish).mockClear();
    frames.pop();
    contents.emit("audio-state-changed", { audible: false });
    expect(readNowPlaying()).toBeNull();
    expect(publisher.publish).toHaveBeenCalledWith(
      "browser.now-playing-changed",
      null,
    );
  });

  it("goes when the page crashes, leaving another page's card", () => {
    const crashed = guest();
    crashed.says("Slow Weather");
    const other = guest();
    other.says("Night Drive");
    crashed.state.crashed = true;
    expect(readNowPlaying()?.title).toBe("Night Drive");
    crashed.contents.emit("audio-state-changed", { audible: false });
    other.show(true);
    expect(readNowPlaying()).toBeNull();
  });

  it("goes when the page loads another document", () => {
    const { contents, says } = guest();
    says("Slow Weather");
    contents.emit("did-navigate");
    expect(readNowPlaying()).toBeNull();
  });
});
