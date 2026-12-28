import { type AbsolutePath } from "@instrument-org/workspace/schemas";
import {
  type BrowserConfig,
  type PageSight,
} from "@instrument-org/workspace/workspace-host-protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const manager = vi.hoisted(() => ({
  asleep: false,
  changed: new Set<() => void>(),
  reads: 0,
  sight: { drawn: true } as PageSight,
  sightChanged: new Set<() => void>(),
}));

vi.mock("@/electron-main/browser-view/page-clocks", () => ({
  onPageSightChange: (changed: () => void) => {
    manager.sightChanged.add(changed);
    return () => manager.sightChanged.delete(changed);
  },
  pageSight: () => manager.sight,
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
        isGuestAsleep: () => manager.asleep,
        personInputAt: () => undefined,
        tabsWithSoundNews: () => [],
      } satisfies Partial<BrowserConfig>,
      onGuestsChanged: (changed: () => void) => {
        manager.changed.add(changed);
        return () => manager.changed.delete(changed);
      },
      targetIds: () => {
        manager.reads += 1;
        return [targetId];
      },
    }),
  };
});

const { browserState, GUESTS_READ_AGAIN_MS } = await import("./browser");

function guestsChanged() {
  for (const changed of manager.changed) {
    changed();
  }
}

describe("main's state of the in-app browser views", () => {
  beforeEach(() => {
    manager.asleep = false;
    manager.reads = 0;
    manager.sight = { drawn: true };
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pushes the guests once for the changes made in one go, and only when they read otherwise", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.asleep = true;
    guestsChanged();
    guestsChanged();
    await Promise.resolve();
    guestsChanged();
    await Promise.resolve();

    expect(pushed).toEqual([{ guests: { ...browserState.full().guests } }]);
    expect(pushed[0]).toMatchObject({
      guests: { tab_00000000018888888888888888: { asleep: true } },
    });
    stop();
  });

  it("pushes a page's leaving the screen as its window lets go of it", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.sight = { drawn: false, leftAloneAt: 1_600_000 };
    for (const changed of manager.sightChanged) {
      changed();
    }
    await Promise.resolve();

    expect(pushed).toMatchObject([
      {
        guests: {
          tab_00000000018888888888888888: {
            sight: { drawn: false, leftAloneAt: 1_600_000 },
          },
        },
      },
    ]);
    stop();
  });

  it("tells a change against the views last read whole, so a run sent them mid-change hears the change undone", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.asleep = true;
    guestsChanged();
    const sentWhole = browserState.full();
    manager.asleep = false;
    guestsChanged();
    await Promise.resolve();

    expect(sentWhole).toMatchObject({
      guests: { tab_00000000018888888888888888: { asleep: true } },
    });
    expect(pushed).toMatchObject([
      { guests: { tab_00000000018888888888888888: { asleep: false } } },
    ]);
    stop();
  });

  it("pushes an agent's work in a page out of sight on a clock, since no guest announces it", async () => {
    const pushed: unknown[] = [];
    manager.sight = { drawn: false, leftAloneAt: 1_600_000 };
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.sight = { drawn: false, leftAloneAt: 1_700_000 };
    vi.advanceTimersByTime(GUESTS_READ_AGAIN_MS);
    await Promise.resolve();

    expect(pushed).toMatchObject([
      {
        guests: {
          tab_00000000018888888888888888: {
            sight: { drawn: false, leftAloneAt: 1_700_000 },
          },
        },
      },
    ]);
    stop();
  });

  it("pushes and reads nothing once stopped, even for a change made before", async () => {
    const pushed: unknown[] = [];
    const stop = browserState.changes((changed) => pushed.push(changed));

    manager.asleep = true;
    guestsChanged();
    stop();
    await Promise.resolve();
    const before = manager.reads;
    vi.advanceTimersByTime(GUESTS_READ_AGAIN_MS);
    await Promise.resolve();

    expect(pushed).toEqual([]);
    expect(manager.reads).toBe(before);
    expect([manager.changed.size, manager.sightChanged.size]).toEqual([0, 0]);
  });
});
