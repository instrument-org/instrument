import { type AbsolutePath } from "@instrument-org/workspace/electron";
import { type BrowserConfig } from "@instrument-org/workspace/workspace-host-protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const manager = vi.hoisted(() => ({
  asleep: false,
  changed: new Set<() => void>(),
  costReads: 0,
  pageTabs: 1,
}));

vi.mock("@/electron-main/browser-view/manager", () => {
  const targetId = "tab_00000000018888888888888888";
  return {
    getBrowserViewManager: () => ({
      browser: {
        getTargetAddress: () => "https://example.com/",
        getTargetMeta: () => ({
          // What a guest's partition folder is named, unread here.
          partitionDir: "/profiles/one" as AbsolutePath,
        }),
        guestCost: () => {
          manager.costReads += 1;
          return null;
        },
        isGuestAsleep: () => manager.asleep,
        isGuestBusy: () => false,
        isGuestEdited: () => false,
        isGuestPopup: () => false,
        pageTabCount: () => manager.pageTabs,
        personInputAt: () => undefined,
        tabsWithSoundNews: () => [],
      } satisfies Partial<BrowserConfig>,
      onGuestsChanged: (changed: () => void) => {
        manager.changed.add(changed);
        return () => manager.changed.delete(changed);
      },
      targetIds: () => [targetId],
    }),
  };
});
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return { ipcMain: new EventEmitter() };
});

const { browserState, GUESTS_READ_AGAIN_MS } = await import("./browser");
const { ipcMain } = await import("electron");
const { PAGE_EDIT_CHANNEL } = await import("@/shared/browser-guest-channels");

function guestsChanged() {
  for (const changed of manager.changed) {
    changed();
  }
}

describe("main's state of the in-app browser views", () => {
  beforeEach(() => {
    manager.asleep = false;
    manager.costReads = 0;
    manager.pageTabs = 1;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pushes the guests once for the changes made in one go, and each field only when it reads otherwise", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.asleep = true;
    guestsChanged();
    guestsChanged();
    await Promise.resolve();
    guestsChanged();
    await Promise.resolve();
    manager.pageTabs = 2;
    guestsChanged();
    await Promise.resolve();

    expect(pushed).toEqual([
      { guests: { ...browserState.full().guests } },
      { pageTabCount: 2 },
    ]);
    expect(pushed[0]).toMatchObject({
      guests: { tab_00000000018888888888888888: { asleep: true } },
    });
    stop();
  });

  it("tells a change against the views last read whole, so a run sent them mid-change hears the change undone", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.pageTabs = 2;
    guestsChanged();
    const sentWhole = browserState.full();
    manager.pageTabs = 1;
    guestsChanged();
    await Promise.resolve();

    expect(sentWhole.pageTabCount).toBe(2);
    expect(pushed).toEqual([{ pageTabCount: 1 }]);
    stop();
  });

  it("reads the guests again as a page says a person entered something, and on a clock", async () => {
    const stop = browserState.changes(() => undefined);
    const readAfter = async (change: () => void) => {
      const before = manager.costReads;
      change();
      await Promise.resolve();
      return manager.costReads - before;
    };

    expect(await readAfter(() => ipcMain.emit(PAGE_EDIT_CHANNEL, {}))).toBe(1);
    expect(
      await readAfter(() => vi.advanceTimersByTime(GUESTS_READ_AGAIN_MS)),
    ).toBe(1);
    expect(await readAfter(() => ipcMain.emit("another-channel", {}))).toBe(0);
    stop();
  });

  it("pushes and reads nothing once stopped, even for a change made before", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.asleep = true;
    guestsChanged();
    stop();
    await Promise.resolve();
    const before = manager.costReads;
    ipcMain.emit(PAGE_EDIT_CHANNEL, {});
    vi.advanceTimersByTime(GUESTS_READ_AGAIN_MS);
    await Promise.resolve();

    expect(pushed).toEqual([]);
    expect(manager.costReads).toBe(before);
    expect(manager.changed.size).toBe(0);
  });
});
