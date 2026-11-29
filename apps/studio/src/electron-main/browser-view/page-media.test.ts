import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/electron";
import { type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { published } = vi.hoisted(() => ({ published: [] as string[] }));

vi.mock("electron", () => ({
  app: { on: vi.fn() },
  webFrameMain: { fromId: () => undefined },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: (name: string) => {
      published.push(name);
    },
  },
}));

import { type BrowserEntry } from "./entry";
import { guests } from "./guest-registry";
import {
  listPageMedia,
  SOUND_MARK_LINGER_MS,
  watchPageMedia,
} from "./page-media";

let nextId = 500;

/** A tab's guest the registry tracks and the media list follows. */
function guest(targetId: BrowserTargetId) {
  const state = { destroyed: false, muted: false };
  // Electron's WebContents is a Node EventEmitter.
  const contents = Object.assign(new EventEmitter(), {
    id: nextId++,
    isAudioMuted: () => state.muted,
    isDestroyed: () => state.destroyed,
  });
  const record = guests.track(contents as unknown as WebContents, "webview");
  record.entry = { targetId } as BrowserEntry;
  watchPageMedia(record);
  return { contents, record, state };
}

const of = (targetId: BrowserTargetId) =>
  listPageMedia().find((each) => each.targetId === targetId);

describe("what a tab's page plays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    published.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows sound from its start until two seconds after it stops", () => {
    const targetId = browserTargetOf(StoreId.newTabId());
    const { contents } = guest(targetId);

    contents.emit("audio-state-changed", { audible: true });
    expect(of(targetId)?.sound).toBe("playing");
    expect(published).toEqual(["browser.media-changed"]);

    contents.emit("audio-state-changed", { audible: false });
    vi.advanceTimersByTime(SOUND_MARK_LINGER_MS - 1);
    expect(of(targetId)?.sound).toBe("playing");

    contents.emit("audio-state-changed", { audible: true });
    vi.advanceTimersByTime(SOUND_MARK_LINGER_MS);
    expect(of(targetId)?.sound).toBe("playing");

    contents.emit("audio-state-changed", { audible: false });
    vi.advanceTimersByTime(SOUND_MARK_LINGER_MS);
    expect(of(targetId)).toBeUndefined();
    expect(published).toEqual([
      "browser.media-changed",
      "browser.media-changed",
    ]);
  });

  it("says muted for a page nobody has let play sound, and drops a page that went", () => {
    const targetId = browserTargetOf(StoreId.newTabId());
    const { contents, state } = guest(targetId);
    state.muted = true;
    contents.emit("audio-state-changed", { audible: true });
    expect(of(targetId)?.sound).toBe("muted");

    state.destroyed = true;
    contents.emit("destroyed");
    expect(of(targetId)).toBeUndefined();
  });

  it("lists a floating video with no sound", () => {
    const targetId = browserTargetOf(StoreId.newTabId());
    const { record } = guest(targetId);
    record.pictureInPicture = true;
    expect(of(targetId)).toEqual({
      pictureInPicture: true,
      sound: null,
      targetId,
    });
  });
});
