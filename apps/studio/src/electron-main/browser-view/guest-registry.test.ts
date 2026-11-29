import type {
  AbsolutePath,
  BrowserTargetId,
} from "@instrument-org/workspace/electron";
import type { Session, WebContents } from "electron";

import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import { createEntry } from "./entry";
import {
  createGuestRegistry,
  isHeldForMedia,
  RECENT_SOUND_MS,
} from "./guest-registry";

const { createdListeners, liveFrames } = vi.hoisted(() => ({
  createdListeners: [] as ((event: unknown, contents: unknown) => void)[],
  liveFrames: new Set<string>(),
}));

vi.mock("electron", () => ({
  app: {
    on: (
      _name: "web-contents-created",
      listener: (event: unknown, contents: unknown) => void,
    ) => {
      createdListeners.push(listener);
    },
  },
  webFrameMain: {
    fromId: (processId: number, routingId: number) =>
      liveFrames.has(`${processId}:${routingId}`) ? {} : undefined,
  },
}));

let nextId = 1;

/** A web contents as the registry hears one: its id, type, session and events. */
function contentsIn(session: object, type: "webview" | "window" = "webview") {
  // Electron's WebContents is a Node EventEmitter.
  return Object.assign(new EventEmitter(), {
    getType: () => type,
    id: nextId++,
    isAudioMuted: () => false,
    session,
  });
}

/** A frame committing a document, as `did-frame-navigate` reports one. */
function commit(contents: EventEmitter, routingId: number, url: string) {
  liveFrames.add(`4:${routingId}`);
  contents.emit("did-frame-navigate", {}, url, -1, "", false, 4, routingId);
}

function entryFor(targetId: BrowserTargetId = randomTarget()) {
  return createEntry({
    partitionDir: "/tmp/profile" as AbsolutePath,
    targetId,
  });
}

function randomTarget() {
  return browserTargetOf(StoreId.newTabId());
}

describe("createGuestRegistry", () => {
  it("records a frame's document by what it committed, not where it moved its address", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    registry.track(contents as unknown as WebContents, "webview");

    commit(contents, 1, "file:///Users/casey/site/index.html");
    contents.emit("did-navigate-in-page", {}, "file:///etc/z.html", true, 4, 1);

    expect(
      registry.documentOf(contents.id, { processId: 4, routingId: 1 }),
    ).toBe("file:///Users/casey/site/index.html");
    expect(
      registry.addressOf(contents.id, { processId: 4, routingId: 1 }),
    ).toBe("file:///Users/casey/site/index.html");
  });

  it("says where a web page moved within its document, until it loads another", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    registry.track(contents as unknown as WebContents, "webview");
    const frame = { processId: 4, routingId: 1 };

    commit(contents, 1, "https://shop.test/cart");
    contents.emit(
      "did-navigate-in-page",
      {},
      "https://shop.test/contract",
      true,
      4,
      1,
    );
    expect(registry.addressOf(contents.id, frame)).toBe(
      "https://shop.test/contract",
    );
    expect(registry.documentOf(contents.id, frame)).toBe(
      "https://shop.test/cart",
    );

    commit(contents, 1, "https://shop.test/orders");
    expect(registry.addressOf(contents.id, frame)).toBe(
      "https://shop.test/orders",
    );
  });

  it("forgets a frame that no longer exists", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    registry.track(contents as unknown as WebContents, "webview");
    commit(contents, 2, "https://example.com/ad");
    liveFrames.delete("4:2");
    commit(contents, 3, "https://example.com/");

    expect(
      registry.documentOf(contents.id, { processId: 4, routingId: 2 }),
    ).toBeUndefined();
  });

  it("answers nothing for a frame whose page went away mid-read", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    registry.track(contents as unknown as WebContents, "webview");
    commit(contents, 1, "https://example.com/");
    const disposed = {
      get processId(): number {
        throw new Error(
          "Render frame was disposed before WebFrameMain could be accessed",
        );
      },
      routingId: 1,
    };

    expect(registry.documentOf(contents.id, disposed)).toBeUndefined();
    expect(registry.addressOf(contents.id, disposed)).toBeUndefined();
  });

  it("answers for a contents only once one names it", () => {
    const registry = createGuestRegistry();
    expect(
      registry.documentOf(undefined, { processId: 4, routingId: 1 }),
    ).toBeUndefined();
    expect(registry.entryOf(999)).toBeUndefined();
  });

  it("finds the tab's entry a guest is bound to, until the guest goes", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    registry.track(contents as unknown as WebContents, "webview");
    const entry = entryFor();

    registry.bind(contents.id, entry);
    expect(registry.entryOf(contents.id)).toBe(entry);

    contents.emit("destroyed");
    expect(registry.get(contents.id)).toBeUndefined();
    expect(registry.entryOf(contents.id)).toBeUndefined();
  });

  it("forgets what a person entered once the page loads another document, and only then", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    const record = registry.track(
      contents as unknown as WebContents,
      "webview",
    );
    record.edited = true;

    commit(contents, 2, "https://example.com/frame");
    contents.emit("did-navigate-in-page", {}, "https://example.com/#a", true);
    expect(record.edited).toBe(true);

    contents.emit(
      "did-frame-navigate",
      {},
      "https://example.com/b",
      200,
      "",
      true,
      4,
      1,
    );
    expect(record.edited).toBe(false);
  });

  it("forgets it when a load fails onto an error page, and keeps it when a load is called off", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    const record = registry.track(
      contents as unknown as WebContents,
      "webview",
    );
    record.edited = true;

    contents.emit(
      "did-fail-load",
      {},
      -3,
      "ERR_ABORTED",
      "https://a.test",
      true,
    );
    contents.emit(
      "did-fail-load",
      {},
      -105,
      "ERR_NAME",
      "https://a.test",
      false,
    );
    expect(record.edited).toBe(true);

    contents.emit(
      "did-fail-load",
      {},
      -105,
      "ERR_NAME",
      "https://a.test",
      true,
    );
    expect(record.edited).toBe(false);
  });

  it("exempts the guests of the tabs an agent names from ad blocking, and only while it asks", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    const other = contentsIn({});
    const driven = randomTarget();
    registry.track(contents as unknown as WebContents, "webview");
    registry.track(other as unknown as WebContents, "webview");
    registry.bind(contents.id, entryFor(driven));
    registry.bind(other.id, entryFor());

    expect(registry.setAdBlocking([driven], undefined)).toBe(true);
    expect(registry.setAdBlocking([driven], false)).toBe(false);
    expect(registry.isAdBlockExempt(contents.id)).toBe(true);
    expect(registry.isAdBlockExempt(other.id)).toBe(false);
    expect(registry.setAdBlocking([driven], true)).toBe(true);
    expect(registry.isAdBlockExempt(contents.id)).toBe(false);
  });

  it("never exempts a contents no tab owns", () => {
    const registry = createGuestRegistry();
    const popup = contentsIn({}, "window");
    registry.track(popup as unknown as WebContents, "popup");
    registry.setAdBlocking([randomTarget()], false);

    expect(registry.isAdBlockExempt(popup.id)).toBe(false);
  });

  it("records each contents a watched session makes, in the role it is given", () => {
    const registry = createGuestRegistry();
    const watched = {} as Session;
    const tracked: string[] = [];
    registry.watchSession(
      watched,
      (contents) => (contents.getType() === "webview" ? "webview" : "popup"),
      (record) => {
        tracked.push(record.role);
      },
    );
    const guest = contentsIn(watched);
    const popup = contentsIn(watched, "window");
    const elsewhere = contentsIn({});

    for (const contents of [guest, popup, elsewhere]) {
      for (const listener of createdListeners) {
        listener({}, contents);
      }
    }

    expect(tracked).toEqual(["webview", "popup"]);
    expect(registry.get(guest.id)?.role).toBe("webview");
    expect(registry.get(popup.id)?.role).toBe("popup");
    expect(registry.get(elsewhere.id)).toBeUndefined();
  });
});

describe("isHeldForMedia", () => {
  it.each([
    ["never made sound", { pictureInPicture: false, soundChangedAt: 0 }, false],
    [
      "quiet just under a minute",
      {
        pictureInPicture: false,
        soundChangedAt: 1_000_000 - RECENT_SOUND_MS + 1,
      },
      true,
    ],
    [
      "quiet a minute",
      { pictureInPicture: false, soundChangedAt: 1_000_000 - RECENT_SOUND_MS },
      false,
    ],
    [
      "floating a video, long quiet",
      { pictureInPicture: true, soundChangedAt: 0 },
      true,
    ],
  ] as const)("%s", (_case, record, expected) => {
    expect(isHeldForMedia(record, 1_000_000)).toBe(expected);
  });

  it("times the quiet from the page's sound stopping, and forgets a floating video with its document", () => {
    const registry = createGuestRegistry();
    const contents = contentsIn({});
    const record = registry.track(
      contents as unknown as WebContents,
      "webview",
    );
    vi.useFakeTimers({ now: 5_000 });
    try {
      contents.emit("audio-state-changed", { audible: true });
      vi.setSystemTime(65_000);
      contents.emit("audio-state-changed", { audible: false });
      expect(record.soundChangedAt).toBe(65_000);
      expect(isHeldForMedia(record, 65_000 + RECENT_SOUND_MS - 1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }

    record.pictureInPicture = true;
    contents.emit(
      "did-frame-navigate",
      {},
      "https://example.com/",
      -1,
      "",
      true,
      4,
      1,
    );
    expect(record.pictureInPicture).toBe(false);
  });
});
