import { type KeptFile } from "@/shared/kept-state";
import { EventEmitter } from "node:events";
import { beforeEach, expect, it, vi } from "vitest";

import { followAppZoom } from "./app-zoom";

const mocks = vi.hoisted(() => ({
  heard: undefined as ((file: KeptFile, key: string) => void) | undefined,
  zoom: 1,
}));

vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  onKeptStateSet: (listener: (file: KeptFile, key: string) => void) => {
    mocks.heard = listener;
  },
}));
vi.mock("@/electron-main/stores/workspace/window-state", () => ({
  getAppZoom: () => mocks.zoom,
}));
vi.mock("@/electron-main/browser-view/site-zoom", () => ({
  zoomAroundPages: (zoom: () => void) => {
    zoom();
  },
}));

/** A window as main sees it, whose page Chromium starts at `factor`. */
function fakeWindow(url: string, factor = 1) {
  const page = Object.assign(new EventEmitter(), {
    factor,
    getURL: () => url,
    getZoomFactor: () => page.factor,
    setZoomFactor: (next: number) => {
      page.factor = next;
    },
  });
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: page,
  });
}

beforeEach(() => {
  mocks.zoom = 1;
});

it("puts a document at the kept zoom as it commits, over what Chromium remembered", () => {
  mocks.zoom = 1.25;
  const window = fakeWindow("app://bundle/", 1.5);
  followAppZoom(window as never);
  window.webContents.emit("did-navigate");
  expect(window.webContents.factor).toBe(1.25);
});

it("zooms every window as the kept zoom changes, and places what is over each", () => {
  const placed = vi.fn();
  const one = fakeWindow("app://bundle/");
  const other = fakeWindow("app://bundle/");
  followAppZoom(one as never, placed);
  followAppZoom(other as never);
  mocks.zoom = 0.8;
  mocks.heard?.("view", "zoom.v1");
  expect([one.webContents.factor, other.webContents.factor]).toEqual([
    0.8, 0.8,
  ]);
  expect(placed).toHaveBeenCalledExactlyOnceWith(0.8);
});

it("zooms a window again that Chromium let go of as it came back", () => {
  mocks.zoom = 1.25;
  const window = fakeWindow("app://bundle/");
  followAppZoom(window as never);
  window.emit("restore");
  expect(window.webContents.factor).toBe(1.25);
});

it("leaves the launch's own page, which draws itself at the zoom", () => {
  mocks.zoom = 1.25;
  const window = fakeWindow("data:text/html,shape");
  followAppZoom(window as never);
  window.webContents.emit("did-navigate");
  expect(window.webContents.factor).toBe(1);
});
