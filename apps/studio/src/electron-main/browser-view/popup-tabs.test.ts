import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";

import { forwardPopupEvents, popupState } from "./popup-tabs";

vi.mock("electron", () => ({ webContents: {} }));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: () => undefined },
}));

it("keeps the icons a popup's page named, for a window that comes to it later, until it moves to another document", () => {
  const page = Object.assign(new EventEmitter(), {
    getTitle: () => "",
    getURL: () => "https://shop.example/print",
    getZoomFactor: () => 1,
    id: 7,
    isDestroyed: () => false,
    isLoading: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  }) as unknown as WebContents;
  forwardPopupEvents("popup" as BrowserTargetId, page);

  page.emit("page-favicon-updated", {}, ["https://shop.example/icon.svg"]);
  expect(popupState(page).favicons).toEqual(["https://shop.example/icon.svg"]);

  page.emit("did-navigate", {}, "https://other.example/", 200);
  expect(popupState(page).favicons).toEqual([]);
});
