import { PAGE_PICTURE_IN_PICTURE_CHANNEL } from "@/shared/browser-guest-channels";
import { type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

const { heard } = vi.hoisted(() => ({
  heard: new Map<string, (event: unknown, floating: unknown) => void>(),
}));

vi.mock("electron", () => ({
  app: { on: vi.fn() },
  ipcMain: {
    on: (
      channel: string,
      listener: (event: unknown, floating: unknown) => void,
    ) => {
      heard.set(channel, listener);
    },
  },
  webFrameMain: { fromId: () => undefined },
}));
vi.mock("./log", () => ({ log: { info: vi.fn() } }));

import { guests } from "./guest-registry";
import { listenForPictureInPicture } from "./page-picture-in-picture";

const MAIN = { frameTreeNodeId: 1 };
let nextId = 300;

function guest() {
  // Electron's WebContents is a Node EventEmitter.
  const contents = Object.assign(new EventEmitter(), {
    id: nextId++,
    mainFrame: MAIN,
  }) as unknown as WebContents;
  return { contents, record: guests.track(contents, "webview") };
}

describe("a page saying its video floats", () => {
  listenForPictureInPicture();
  const say = (contents: WebContents, floating: unknown, frame = MAIN) => {
    heard.get(PAGE_PICTURE_IN_PICTURE_CHANNEL)?.(
      { sender: contents, senderFrame: frame },
      floating,
    );
  };

  it("marks the page while its video floats", () => {
    const { contents, record } = guest();
    say(contents, true);
    expect(record.pictureInPicture).toBe(true);
    say(contents, false);
    expect(record.pictureInPicture).toBe(false);
  });

  it("marks the page while a frame's video floats, until that frame says it stopped", () => {
    const { contents, record } = guest();
    const frame = { frameTreeNodeId: 7 };
    say(contents, true, frame);
    expect(record.pictureInPicture).toBe(true);
    say(contents, false);
    expect(record.pictureInPicture).toBe(true);
    say(contents, false, frame);
    expect(record.pictureInPicture).toBe(false);
  });

  it("takes nothing but true as floating", () => {
    const { contents, record } = guest();
    say(contents, "true");
    expect(record.pictureInPicture).toBe(false);
  });
});
