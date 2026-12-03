import {
  PAGE_PICTURE_IN_PICTURE_ASK_CHANNEL,
  PAGE_PICTURE_IN_PICTURE_CHANNEL,
} from "@/shared/page-editor-channels";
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
import { USER_INPUT_WINDOW_MS } from "./external-app-links";
import {
  listenForPictureInPicture,
  mayFloatVideo,
} from "./page-picture-in-picture";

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

  it("leaves out a frame below the main one and anything but true", () => {
    const { contents, record } = guest();
    say(contents, true, { frameTreeNodeId: 7 });
    say(contents, "true");
    expect(record.pictureInPicture).toBe(false);
  });
});

describe("a page asking to float a video", () => {
  listenForPictureInPicture();
  const ask = (contents: WebContents) => {
    const event = { returnValue: undefined as unknown, sender: contents };
    heard.get(PAGE_PICTURE_IN_PICTURE_ASK_CHANNEL)?.(event, undefined);
    return event.returnValue;
  };

  it("may when a person just used the tab, and not on an agent's click alone", () => {
    const { contents, record } = guest();
    expect(ask(contents)).toBe(false);

    record.userInputAt = Date.now();
    expect(ask(contents)).toBe(true);
  });

  it("may not once the person's input is old", () => {
    const { record } = guest();
    record.userInputAt = 1000;
    expect(mayFloatVideo(record, 1000 + USER_INPUT_WINDOW_MS + 1)).toBe(false);
  });

  it("may move a video already floating to another", () => {
    const { record } = guest();
    record.pictureInPicture = true;
    expect(mayFloatVideo(record)).toBe(true);
  });
});
