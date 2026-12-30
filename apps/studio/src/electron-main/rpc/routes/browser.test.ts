import { browserTargetOf, StoreId } from "@instrument-org/workspace/schemas";
import { call, os } from "@orpc/server";
import { describe, expect, it, vi } from "vitest";

import { TargetClosedError } from "@/electron-main/browser-view/entry";
import { publisher } from "@/electron-main/rpc/publisher";

import { type InitialRPCContext } from "../context";
import { browser } from "./browser";

vi.mock("@/electron-main/rpc/base", () => ({
  base: os.errors({}),
  devOnly: os,
}));
vi.mock("electron", () => ({ app: {}, Menu: {}, nativeTheme: {} }));
vi.mock("@/electron-main/browser-view/manager", () => ({
  // No page is up any more, the opener's included.
  getBrowserViewManager: () => ({ isHostOf: () => false }),
}));

// What the other routes reach, much of which opens Electron as it loads.
vi.mock("@/electron-main/browser-view/guest-session", () => ({}));
vi.mock("@/electron-main/browser-view/page-actions", () => ({}));
vi.mock("@/electron-main/windows/app-window", () => ({}));
vi.mock("@/electron-main/windows/foreground", () => ({}));

const openTabGuest = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("@/electron-main/stores/workspace/tab-guests", () => ({
  openTabGuest,
}));

describe("opening a tab's page", () => {
  const targetId = browserTargetOf(StoreId.newTabId());
  const open = () =>
    call(
      browser.open,
      { targetId },
      { context: { webContentsId: 1 } as InitialRPCContext },
    );

  it("fails when no page could be made, and not for a tab closed meanwhile", async () => {
    openTabGuest.mockRejectedValueOnce(new TargetClosedError(targetId));
    await expect(open()).resolves.toBeUndefined();

    openTabGuest.mockRejectedValueOnce(new Error("browser attach timed out"));
    await expect(open()).rejects.toMatchObject({
      code: "BROWSER_OPEN_FAILED",
    });
  });
});

describe("a popup that closed itself", () => {
  it("is heard of in the window that showed it, its page and its opener's both gone", async () => {
    const stop = new AbortController();
    const heard: unknown[] = [];
    const listen = async (webContentsId: number) => {
      const context = { webContentsId } as InitialRPCContext;
      const events = await call(browser.events.popupClosed, undefined, {
        context,
        signal: stop.signal,
      });
      for await (const event of events) {
        heard.push([webContentsId, event]);
      }
    };
    const subscribe = vi.spyOn(publisher, "subscribe");
    const listening = Promise.allSettled([listen(1), listen(2)]);
    await vi.waitFor(() => {
      expect(subscribe).toHaveBeenCalledTimes(2);
    });
    const closed = {
      hostId: 2,
      openerId: browserTargetOf(StoreId.newTabId()),
      targetId: browserTargetOf(StoreId.newTabId()),
    };

    publisher.publish("browser.popup-closed", closed);
    await vi.waitFor(() => {
      expect(heard).toEqual([[2, closed]]);
    });

    stop.abort();
    await listening;
  });
});
