import { splitTabGroups } from "@/shared/window/tab-members";
import { WINDOW_TABS_KEY } from "@/shared/kept-state";
import { takeRestored } from "@/electron-main/browser-view/history-intents";
import { CdpCommandTimeoutError } from "@instrument-org/workspace/browser";
import {
  browserTargetOf,
  VisitIdSchema,
} from "@instrument-org/workspace/schemas";
import { beforeEach, describe, expect, it, vi } from "vitest";

const PAGE = vi.hoisted(() => ({
  asked: "https://example.com/asked",
  blank: "about:blank",
  kept: "https://example.com/kept",
}));

/**
 * Main's browser-view manager as far as opening a tab's guest goes: the
 * first `createTarget` of a target makes its entry, taking the history kept
 * for it, and every later one waits on the same attach. A guest that took a
 * kept history stands on its page, any other on the blank one, and a load
 * answers as it commits (`commit`) or fails (`fail`).
 */
const manager = vi.hoisted(() => {
  interface Guest {
    address: string;
    attach: Promise<void>;
    attached: () => void;
    failed: (error: Error) => void;
  }
  const changed = new Set<() => void>();
  const guests = new Map<string, Guest>();
  const loading: { fail: (error: Error) => void; commit: () => void }[] = [];
  const fake = {
    allowSound: vi.fn(),
    /** The guest of `target` commits a page at `url`. */
    arrive: (target: string, url: string) => {
      const guest = guests.get(target);
      if (guest) {
        guest.address = url;
      }
      for (const listener of changed) {
        listener();
      }
    },
    /** The guest of `target` attaches. */
    attach: (target: string) => {
      guests.get(target)?.attached();
    },
    browser: {
      createTarget: vi.fn(
        (target: string, _dir: string, _host: unknown, restoreUrl?: string) => {
          const existing = guests.get(target);
          if (existing) {
            return existing.attach;
          }
          let attached: () => void = () => undefined;
          let failed: (error: Error) => void = () => undefined;
          const attach = new Promise<void>((resolve, reject) => {
            attached = resolve;
            failed = reject;
          });
          guests.set(target, {
            address:
              restoreUrl !== undefined && fake.kept.has(target)
                ? restoreUrl
                : PAGE.blank,
            attach,
            attached,
            failed,
          });
          return attach;
        },
      ),
      getTargetAddress: (target: string) => guests.get(target)?.address,
      getTargetMeta: (target: string) =>
        guests.has(target) ? { partitionDir: "" } : null,
      /** Every guest up but the spares. */
      listTargets: () =>
        Promise.resolve(
          [...guests].map(([id, { address }]) => ({
            id,
            title: "",
            type: "page",
            url: address,
          })),
        ),
    },
    commit: () => {
      for (const load of loading.splice(0)) {
        load.commit();
      }
    },
    fail: (error: Error) => {
      for (const load of loading.splice(0)) {
        load.fail(error);
      }
    },
    guests,
    /** The targets a history is kept for. */
    kept: new Set<string>(),
    loadPage: vi.fn(
      (target: string, url: string) =>
        new Promise<void>((resolve, reject) => {
          loading.push({
            commit: () => {
              fake.arrive(target, url);
              resolve();
            },
            fail: reject,
          });
        }),
    ),
    onGuestsChanged: (listener: () => void) => {
      changed.add(listener);
      return () => {
        changed.delete(listener);
      };
    },
    onTargetDestroyed: () => () => undefined,
    popupOf: (target: string) => (fake.popups.has(target) ? {} : null),
    /** The guests that are popups' own pages. */
    popups: new Set<string>(),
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
const captured = vi.hoisted(() => vi.fn());
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: captured,
}));
/** The host process as main reaches it. */
const host = vi.hoisted(() => ({ postToHost: vi.fn(), started: false }));
const runs = vi.hoisted(() => ({ started: new Set<() => void>() }));
vi.mock("@/electron-main/lib/workspace-host-runs", () => ({
  onHostStarted: (listener: () => void) => {
    runs.started.add(listener);
    return () => runs.started.delete(listener);
  },
}));
vi.mock("@/electron-main/lib/tell-host", () => ({
  isHostRunStarted: () => host.started,
  postToHost: host.postToHost,
}));

const { lastAgentWork, noteAgentWork } =
  await import("@/electron-main/browser-view/agent-work");
const {
  guestArrived,
  guestsToEnd,
  keptTabIds,
  makeTabGuest,
  NO_TAB_GUESTS,
  openTabGuest,
  registerGuestsWithEachRun,
} = await import("./tab-guests");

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

const targetId = browserTargetOf(open);
/** Lets every promise already settled run on. */
const settled = () => new Promise(setImmediate);
/** What was loaded in the guest, in turn. */
const loads = () => manager.loadPage.mock.calls.map(([, url]) => url);

beforeEach(() => {
  host.started = true;
  manager.guests.clear();
  manager.kept.clear();
  manager.popups.clear();
  manager.commit();
  vi.clearAllMocks();
});

describe("openTabGuest", () => {
  it("leaves the page to an address opened beside a restore of the same tab, whichever came first", async () => {
    // A window opening a tab at an address also draws it, and a tab drawn
    // with no guest asks for a restore of where it stands.
    const restores = [
      openTabGuest({ restoreUrl: PAGE.kept, targetId }),
      openTabGuest({ targetId, url: PAGE.asked }),
      openTabGuest({ restoreUrl: PAGE.kept, targetId }),
    ];
    manager.attach(targetId);
    await settled();
    manager.commit();
    await Promise.all(restores);

    expect(loads()).toEqual([PAGE.asked]);
    expect(takeRestored(targetId, [PAGE.kept])).toBe(false);
  });

  it("lets the address opened last win", async () => {
    const opens = [
      openTabGuest({ targetId, url: "https://example.com/first" }),
      openTabGuest({ targetId, url: PAGE.asked }),
    ];
    manager.attach(targetId);
    await settled();
    manager.commit();
    await Promise.all(opens);

    expect(loads().at(-1)).toBe(PAGE.asked);
  });

  it("sends a tab that comes up blank back where it stood, as a reopening and no visit", async () => {
    const opened = openTabGuest({ restoreUrl: PAGE.kept, targetId });
    manager.attach(targetId);
    await settled();
    manager.commit();
    await opened;

    expect(loads()).toEqual([PAGE.kept]);
    expect(takeRestored(targetId, [PAGE.kept])).toBe(true);
  });

  it("leaves a popup's page where its opener sent it, blank where that was a file", async () => {
    manager.popups.add(targetId);
    const opened = openTabGuest({ restoreUrl: PAGE.kept, targetId });
    manager.attach(targetId);
    await settled();
    manager.commit();
    await opened;

    expect(loads()).toEqual([]);
  });

  it("leaves a page already up alone", async () => {
    const first = openTabGuest({ targetId, url: PAGE.asked });
    manager.attach(targetId);
    await settled();
    manager.commit();
    await first;
    manager.loadPage.mockClear();

    await openTabGuest({ restoreUrl: PAGE.kept, targetId });

    expect(loads()).toEqual([]);
  });

  it("tells the host nothing of a guest that failed to attach, and fails", async () => {
    const opened = openTabGuest({ targetId, url: PAGE.asked });
    manager.guests.get(targetId)?.failed(new Error("attach timed out"));

    await expect(opened).rejects.toThrow("attach timed out");
    expect(host.postToHost).not.toHaveBeenCalled();
    expect(loads()).toEqual([]);
  });

  it.each([
    ["reports a load that failed", new Error("no frame"), true, 1],
    [
      "does not report a server slow to answer",
      new CdpCommandTimeoutError("Page.navigate", "timed out"),
      true,
      0,
    ],
    [
      "does not report the load of a tab closed under it",
      new Error("target closed"),
      false,
      0,
    ],
  ])("%s, the tab open as asked", async (_, error, isUp, reports) => {
    const opened = openTabGuest({ targetId, url: PAGE.asked });
    manager.attach(targetId);
    await settled();
    if (!isUp) {
      manager.guests.delete(targetId);
    }
    manager.fail(error);

    await opened;
    expect(captured).toHaveBeenCalledTimes(reports);
  });
});

describe("makeTabGuest", () => {
  it("makes one page for a let-go tab an agent asks for at the same moment, with its window and history, and has told the host of it by the agent's answer", async () => {
    manager.kept.add(targetId);
    makeTabGuest({ id: open, restoreUrl: PAGE.kept }, 7);
    // The agent's own ask for the page, right after its restore is answered.
    const toldByAnswer = manager.browser
      .createTarget(targetId, "/machine/browser/session", undefined)
      .then(() => host.postToHost.mock.calls.length);

    expect(manager.browser.createTarget.mock.calls[0]).toEqual([
      targetId,
      "/machine/browser/session",
      { webContentsId: 7 },
      PAGE.kept,
    ]);
    expect(manager.guests.size).toBe(1);
    await settled();
    expect(host.postToHost).not.toHaveBeenCalled();

    manager.attach(targetId);
    expect(await toldByAnswer).toBe(1);
    expect(host.postToHost).toHaveBeenCalledWith({
      targetIds: [targetId],
      type: "registerTabGuests",
    });
    await settled();
    expect(manager.guests.get(targetId)?.address).toBe(PAGE.kept);
    expect(loads()).toEqual([]);
  });

  it("opens the page with no run of the host started", async () => {
    host.started = false;
    makeTabGuest({ allowSound: true, id: open, url: PAGE.asked }, 7);
    manager.attach(targetId);
    await settled();

    expect(manager.allowSound).toHaveBeenCalledWith(targetId);
    expect(loads()).toEqual([PAGE.asked]);
  });

  it("sends a page already loaded nowhere", async () => {
    makeTabGuest({ id: open, isLoaded: true, url: PAGE.asked }, 7);
    manager.attach(targetId);
    await settled();

    expect(loads()).toEqual([]);
  });

  it("counts the guest as on its way until its page commits, however slow its server", async () => {
    makeTabGuest({ id: open, url: PAGE.asked }, 7);
    manager.attach(targetId);
    let isArrived = false;
    const arrived = guestArrived(targetId, 60_000).then(() => {
      isArrived = true;
    });
    await settled();
    manager.fail(new CdpCommandTimeoutError("Page.navigate", "timed out"));
    await settled();
    expect(isArrived).toBe(false);

    manager.arrive(targetId, PAGE.asked);
    await arrived;
    expect(isArrived).toBe(true);
  });
});

describe("registerGuestsWithEachRun", () => {
  it("tells each run that starts every guest up but the spares, one that attached while none ran included, and when an agent last worked in it", async () => {
    registerGuestsWithEachRun();
    noteAgentWork(targetId);
    const workedAt = lastAgentWork(targetId);
    host.started = false;
    makeTabGuest({ id: open, url: PAGE.asked }, 7);
    manager.attach(targetId);
    await settled();
    host.postToHost.mockClear();

    host.started = true;
    for (const started of runs.started) {
      started();
    }
    await settled();
    expect(host.postToHost).toHaveBeenCalledExactlyOnceWith({
      agentAt: new Map([[targetId, workedAt]]),
      targetIds: [targetId],
      type: "registerTabGuests",
    });
  });
});
