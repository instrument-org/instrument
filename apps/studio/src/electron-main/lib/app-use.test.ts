import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  /** Says the person took pages off their history. */
  clearHistory: (): void => {
    throw new Error("Nothing follows the history.");
  },
  kept: undefined as undefined | { day: string; scores: object },
  workedOut: vi.fn(() => Promise.resolve([])),
}));

vi.mock("@/electron-main/stores/workspace/state", () => ({
  keepAppUse: (use: typeof mocks.kept) => {
    mocks.kept = use;
  },
  readAppUse: () => mocks.kept,
}));
vi.mock("@/electron-main/browser-view/history-store", () => ({
  getHistoryStore: () => ({
    changes: {
      subscribe: (_event: string, heard: () => void) => {
        mocks.clearHistory = heard;
      },
    },
    personVisitDays: () => [],
  }),
}));
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({
    internal: {
      appStore: { listApps: () => Promise.resolve({ apps: [], invalid: [] }) },
      chats: { appUse: mocks.workedOut },
    },
  }),
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({ logger: {} }));

import { scoreAppUse, startAppUse } from "./app-use";

const at = (daysAgo: number, hour = 12) =>
  new Date(2026, 5, 30 - daysAgo, hour).getTime();
const NOW = at(0);
const app = (slug: string, ...sites: string[]) => ({ name: slug, sites, slug });

const score = (input: Partial<Parameters<typeof scoreAppUse>[0]>) =>
  scoreAppUse({ apps: [], chats: [], now: NOW, visits: [], ...input });
const visits = (url: string, ...daysAgo: number[]) =>
  daysAgo.map((days) => ({ at: at(days), url }));

describe("scoreAppUse", () => {
  const notes = app("notes", "https://notes.test");
  const mail = app("mail", "https://mail.test");

  it("counts days, not pages, and recent days for more", () => {
    const { mail: busy = 0, notes: steady = 0 } = score({
      apps: [notes, mail],
      visits: [
        ...visits("https://notes.test/", 1, 2, 3),
        ...visits("https://mail.test/", 1, 1, 1, 1, 1, 2),
      ],
    });
    expect(steady).toBeGreaterThan(busy);
    const lately = score({
      apps: [notes, mail],
      visits: [
        ...visits("https://notes.test/", 1, 2),
        ...visits("https://mail.test/", 20, 21),
      ],
    });
    expect(lately["notes"]).toBeGreaterThan(lately["mail"] ?? 0);
  });

  it("leaves today out, so the order holds through the day", () => {
    const before = visits("https://notes.test/", 1, 2);
    expect(
      score({
        apps: [notes],
        visits: [...before, ...visits("https://notes.test/", 0)],
      }),
    ).toEqual(score({ apps: [notes], visits: before }));
  });

  it("gives an app used on one day no score", () => {
    expect(
      score({ apps: [notes], visits: visits("https://notes.test/", 1, 1) }),
    ).toEqual({});
  });

  it("counts a chat's calls and its browser's sites for half a day each", () => {
    const own = score({
      apps: [notes],
      visits: visits("https://notes.test/", 1, 2),
    });
    const called = score({
      apps: [notes],
      chats: [
        { app: "notes", at: at(1) },
        { at: at(2), host: "app.notes.test" },
      ],
    });
    expect(called["notes"]).toBeCloseTo((own["notes"] ?? 0) / 2);
  });

  it("counts a day both used it on once, in full", () => {
    const days = visits("https://notes.test/", 1, 2);
    expect(
      score({
        apps: [notes],
        chats: [{ app: "notes", at: at(1) }],
        visits: days,
      }),
    ).toEqual(score({ apps: [notes], visits: days }));
  });

  it("leaves out pages that are steps of signing in", () => {
    const step = "https://notes.test/oauth?client_id=a&redirect_uri=b";
    expect(score({ apps: [notes], visits: visits(step, 1, 2) })).toEqual({});
  });
});

describe("startAppUse", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("works the day's use out where none is kept, as the next day begins, and once history is cleared", async () => {
    vi.useFakeTimers({ now: at(0) });
    startAppUse();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.workedOut).toHaveBeenCalledTimes(1);

    // The app opened again the same day has it kept.
    startAppUse();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.workedOut).toHaveBeenCalledTimes(1);

    mocks.clearHistory();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.workedOut).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(13 * 60 * 60 * 1000);
    expect(mocks.workedOut).toHaveBeenCalledTimes(3);
  });
});
