import { splitTabGroups } from "@/shared/window/tab-members";
import { WINDOW_TABS_KEY } from "@/shared/kept-state";
import {
  browserTargetOf,
  VisitIdSchema,
} from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Main's browser-view manager, as far as making a tab's guest in it goes. */
const manager = vi.hoisted(() => {
  const changed = new Set<() => void>();
  let attached: () => void = () => undefined;
  const fake = {
    /** Where the guest stands, as the manager reads its address. */
    address: "about:blank" as string | undefined,
    allowSound: (_targetId: unknown) => undefined,
    attach: () => {
      attached();
    },
    browser: {
      createTarget: vi.fn(
        (..._args: unknown[]) =>
          new Promise<void>((resolve) => {
            attached = resolve;
          }),
      ),
      getTargetAddress: () => fake.address,
      getTargetMeta: () => ({ partitionDir: "" }),
    },
    /** The manager telling its listeners a guest changed. */
    guestsChanged: () => {
      for (const listener of changed) {
        listener();
      }
    },
    onGuestsChanged: (listener: () => void) => {
      changed.add(listener);
      return () => {
        changed.delete(listener);
      };
    },
    onTargetDestroyed: () => () => undefined,
  };
  return fake;
});
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => manager,
}));
vi.mock("./kept-state", () => ({}));
vi.mock("@/electron-main/lib/main-place", () => ({
  browserSessionDir: () => "/machine/browser/session",
}));
/** The host process as main reaches it: off unless a test turns it on. */
const host = vi.hoisted(() => {
  let ready: () => void = () => undefined;
  return {
    inHostProcess: false,
    postToHost: vi.fn(),
    ready: () => {
      ready();
    },
    started: false,
    whenHostReady: () =>
      new Promise<void>((resolve) => {
        ready = resolve;
      }),
  };
});
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  isHostRunStarted: () => host.started,
  isInHostProcess: () => host.inHostProcess,
  postToHost: host.postToHost,
  whenHostReady: host.whenHostReady,
}));
const openTabGuest = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock(
  import("@instrument-org/workspace/electron"),
  async (importOriginal) => ({ ...(await importOriginal()), openTabGuest }),
);
vi.mock("@/electron-main/lib/workspace-run", () => ({
  getWorkspaceRun: () => ({
    kind: "started",
    workspaceConfig: { browser: {}, captureException: vi.fn() },
    workspaceRef: { send: vi.fn() },
  }),
}));

const { guestArrived, guestsToEnd, keptTabIds, makeTabGuest, NO_TAB_GUESTS } =
  await import("./tab-guests");

const open = VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMF");
const closed = VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMG");
const visited = VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMH");
const hosted = VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMJ");

const PREFIX = `${WINDOW_TABS_KEY}/`;

describe("keptTabIds", () => {
  it("names each kept tab and the visits back and forward in its history, a window's own pages read apart from the groups", () => {
    const groups = splitTabGroups({
      activeByGroup: { "group:a": open },
      tabs: [
        {
          future: [{ href: "/files", kind: "screen", visitId: "screen-2" }],
          group: "group:a",
          id: open,
          kind: "page",
          openedAt: 0,
          past: [{ kind: "page", openedAt: 0, visitId: visited }],
        },
      ],
    });
    const own = splitTabGroups({
      activeByGroup: {},
      tabs: [
        { drawnIn: { tab: "screen-1" }, id: hosted, kind: "page", openedAt: 0 },
      ],
    });
    const { steps, up } = keptTabIds([
      {
        file: "groups",
        keys: Object.fromEntries(
          [...groups].map(([member, value]) => [PREFIX + member, value]),
        ),
      },
      {
        file: "window",
        keys: Object.fromEntries(
          [...own].map(([member, value]) => [PREFIX + member, value]),
        ),
      },
    ]);
    expect([...up].toSorted()).toEqual([open, hosted].toSorted());
    expect([...steps].toSorted()).toEqual(["screen-2", visited].toSorted());
  });
});

describe("guestsToEnd", () => {
  it("ends the live guest of a tab that went, and keeps the rest", () => {
    const first = guestsToEnd({
      held: new Set([open, closed, visited]),
      live: new Set([
        browserTargetOf(open),
        browserTargetOf(closed),
        browserTargetOf(visited),
      ]),
      memo: NO_TAB_GUESTS,
    });
    expect(first.end).toEqual([]);
    expect(
      guestsToEnd({
        held: new Set([open, visited]),
        live: new Set([
          browserTargetOf(open),
          browserTargetOf(closed),
          browserTargetOf(visited),
        ]),
        memo: first.memo,
      }).end,
    ).toEqual([closed]);
  });

  it("leaves a guest no tab has held yet: an agent's page that has not gone anywhere", () => {
    expect(
      guestsToEnd({
        held: new Set([open]),
        live: new Set([browserTargetOf(open), browserTargetOf(closed)]),
        memo: NO_TAB_GUESTS,
      }).end,
    ).toEqual([]);
  });

  it("ends a guest that comes up after its tab was opened and closed", () => {
    const opened = guestsToEnd({
      held: new Set([closed]),
      live: new Set(),
      memo: NO_TAB_GUESTS,
    });
    const gone = guestsToEnd({
      held: new Set(),
      live: new Set(),
      memo: opened.memo,
    });
    expect(gone.end).toEqual([]);
    expect(
      guestsToEnd({
        held: new Set(),
        live: new Set([browserTargetOf(closed)]),
        memo: gone.memo,
      }).end,
    ).toEqual([closed]);
  });

  it("keeps the guest of a tab kept again, as a step forward back onto its page", () => {
    const opened = guestsToEnd({
      held: new Set([closed]),
      live: new Set([browserTargetOf(closed)]),
      memo: NO_TAB_GUESTS,
    });
    const gone = guestsToEnd({
      held: new Set(),
      live: new Set(),
      memo: opened.memo,
    });
    expect(
      guestsToEnd({
        held: new Set([closed]),
        live: new Set([browserTargetOf(closed)]),
        memo: gone.memo,
      }).end,
    ).toEqual([]);
  });
});

describe("makeTabGuest", () => {
  it("has asked for the guest, with its window and the page to restore, by the time it returns", () => {
    makeTabGuest({ id: open, restoreUrl: "https://example.com/" }, 7);

    expect(openTabGuest).toHaveBeenCalledWith(
      {
        host: { webContentsId: 7 },
        restoreUrl: "https://example.com/",
        targetId: browserTargetOf(open),
      },
      expect.anything(),
    );
  });
});

describe("makeTabGuest, with the workspace in its host process", () => {
  const targetId = browserTargetOf(open);
  /** Lets every promise already settled run on. */
  const settled = () => new Promise(setImmediate);

  beforeEach(() => {
    host.inHostProcess = true;
    host.started = true;
    host.postToHost.mockClear();
    manager.browser.createTarget.mockClear();
    manager.address = "about:blank";
    openTabGuest.mockClear();
  });

  afterEach(() => {
    host.inHostProcess = false;
  });

  it("makes the guest in main's own browser by the time it returns, and tells the started run once it has attached", async () => {
    makeTabGuest({ id: open, restoreUrl: "https://example.com/" }, 7);

    expect(manager.browser.createTarget).toHaveBeenCalledWith(
      targetId,
      "/machine/browser/session",
      { webContentsId: 7 },
      "https://example.com/",
    );
    expect(openTabGuest).not.toHaveBeenCalled();
    await settled();
    expect(host.postToHost).not.toHaveBeenCalled();

    manager.attach();
    await settled();
    expect(host.postToHost).toHaveBeenCalledExactlyOnceWith({
      restoreUrl: "https://example.com/",
      targetId,
      type: "openTabGuest",
    });
  });

  it("tells the next run of a guest that attached after its run ended, once that run has started", async () => {
    makeTabGuest({ id: open, url: "https://example.com/asked" }, 7);
    host.started = false;
    manager.attach();
    await settled();
    expect(host.postToHost).not.toHaveBeenCalled();

    host.started = true;
    host.ready();
    await settled();
    expect(host.postToHost).toHaveBeenCalledExactlyOnceWith({
      targetId,
      type: "openTabGuest",
      url: "https://example.com/asked",
    });
  });

  it("makes no guest while no run has started", () => {
    host.started = false;
    makeTabGuest({ id: open, url: "https://example.com/asked" }, 7);

    expect(manager.browser.createTarget).not.toHaveBeenCalled();
    expect(openTabGuest).not.toHaveBeenCalled();
  });

  it("counts the guest as on its way until the page the host sends it to commits", async () => {
    makeTabGuest({ id: open, url: "https://example.com/asked" }, 7);
    manager.attach();
    let isArrived = false;
    const arrived = guestArrived(targetId, 60_000).then(() => {
      isArrived = true;
    });
    await settled();
    manager.guestsChanged();
    await settled();
    expect(isArrived).toBe(false);

    manager.address = "https://example.com/asked";
    manager.guestsChanged();
    await arrived;
    expect(isArrived).toBe(true);
  });
});
