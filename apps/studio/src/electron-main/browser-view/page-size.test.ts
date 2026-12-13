import {
  PAGE_SIZE_ASK_CHANNEL,
  PAGE_SIZE_CHANNEL,
} from "@/shared/browser-guest-channels";
import { describe, expect, it, vi } from "vitest";

const { heard } = vi.hoisted(() => ({
  heard: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    on: (
      channel: string,
      listener: (event: unknown, ...args: unknown[]) => void,
    ) => {
      heard.set(channel, listener);
    },
  },
}));

import { listenForPageSize } from "./page-size";

listenForPageSize();

function page() {
  const frame = (id: number) => ({
    detached: false,
    frameTreeNodeId: id,
    send: vi.fn(),
  });
  const main = { ...frame(1), framesInSubtree: [] as unknown[] };
  const child = frame(2);
  main.framesInSubtree = [main, child];
  return { child, contents: { mainFrame: main }, main };
}

describe("listenForPageSize", () => {
  it("passes the main frame's size to the frames in the page and answers a frame that asks", () => {
    const { child, contents, main } = page();
    const ask = { returnValue: undefined as unknown, sender: contents };
    heard.get(PAGE_SIZE_ASK_CHANNEL)?.(ask);
    expect(ask.returnValue).toBeNull();

    heard.get(PAGE_SIZE_CHANNEL)?.(
      { sender: contents, senderFrame: main },
      960,
      780,
    );

    expect(child.send).toHaveBeenCalledWith(PAGE_SIZE_CHANNEL, 960, 780);
    expect(main.send).not.toHaveBeenCalled();
    heard.get(PAGE_SIZE_ASK_CHANNEL)?.(ask);
    expect(ask.returnValue).toEqual([960, 780]);
  });

  it("takes no size from a frame in the page", () => {
    const { child, contents } = page();

    heard.get(PAGE_SIZE_CHANNEL)?.(
      { sender: contents, senderFrame: child },
      300,
      200,
    );

    const ask = { returnValue: undefined as unknown, sender: contents };
    heard.get(PAGE_SIZE_ASK_CHANNEL)?.(ask);
    expect(ask.returnValue).toBeNull();
  });
});
