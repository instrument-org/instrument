import { describe, expect, it } from "vitest";

import {
  attemptsAt,
  IDLE_RESTART,
  type IdleRestartFacts,
  type IdleRestartState,
  idleRestartTimings,
  nextAttempts,
  relaunchViewOf,
  relaunchViewOfWindows,
  stepIdleRestart,
} from "./idle-restart-policy";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = 1_000_000_000_000;

const IN_VIEW = { focused: false, fullScreen: false, shown: true };
const NO_WINDOW = { focused: false, fullScreen: false, shown: false };
const FRESH: IdleRestartState = {
  downloads: new Map(),
  noWindowSince: undefined,
  quietSince: undefined,
  readAt: undefined,
};

// Nothing in the way, a window in view behind another app, the person at
// the computer, an update staged a moment ago.
function facts(overrides: Partial<IdleRestartFacts> = {}): IdleRestartFacts {
  return {
    attempts: 0,
    downloads: [],
    lastAutomaticRestartAt: undefined,
    now: T0,
    pageAskedAt: undefined,
    pageEditedAt: undefined,
    person: { awayMs: 0, lockedSince: undefined },
    update: { stagedSince: T0, type: "ready", version: "2.1.0" },
    windows: IN_VIEW,
    work: "idle",
    ...overrides,
  };
}

// Readings one after another, carrying the state along.
function run(readings: IdleRestartFacts[], state = FRESH) {
  let carried = state;
  return readings.map((reading) => {
    const step = stepIdleRestart({ facts: reading, state: carried });
    carried = step.state;
    return step.verdict;
  });
}

const kinds = (verdicts: ReturnType<typeof run>) =>
  verdicts.map((verdict) =>
    verdict.type === "wait" ? verdict.blocker : verdict.reason,
  );

describe("what holds a restart back", () => {
  // Each with the screen locked long enough, which would otherwise restart.
  const locked = { awayMs: 0, lockedSince: T0 - HOUR };
  it.each([
    ["no update", { update: { type: "none" } }, "no-update"],
    [
      "an update being checked or downloaded",
      { update: { type: "busy" } },
      "update-busy",
    ],
    ["two attempts at this update already", { attempts: 2 }, "attempts-used"],
    [
      "a restart less than an hour ago",
      { lastAutomaticRestartAt: T0 - 59 * MINUTE },
      "restarted-recently",
    ],
    ["work running", { work: "busy" }, "work-busy"],
    ["work that could not be counted", { work: "unknown" }, "work-unknown"],
    [
      "a page that would have asked before being left",
      { pageAskedAt: T0 - 9 * MINUTE },
      "page-asks",
    ],
    [
      "something put into a page that evening",
      { pageEditedAt: T0 - 15 * HOUR },
      "page-edited",
    ],
  ] satisfies [string, Partial<IdleRestartFacts>, string][])(
    "%s",
    (_, overrides, blocker) => {
      const step = stepIdleRestart({
        facts: facts({ person: locked, ...overrides }),
        state: { ...FRESH, quietSince: T0 - DAY },
      });
      expect(step.verdict).toEqual({ blocker, type: "wait" });
      expect(step.state.quietSince).toBeUndefined();
    },
  );

  it("looks at the pages again ten minutes after one would have asked", () => {
    expect(
      stepIdleRestart({
        facts: facts({ pageAskedAt: T0 - 10 * MINUTE, person: locked }),
        state: FRESH,
      }).verdict,
    ).toEqual({ reason: "locked", type: "restart" });
  });

  describe("a download", () => {
    // A reading every five minutes from `from` to `to` hours in, each with
    // the downloads as they are then.
    const readings = (
      from: number,
      to: number,
      downloads: (now: number) => IdleRestartFacts["downloads"],
    ) =>
      Array.from({ length: (to - from) * 12 + 1 }, (_, index) => {
        const now = T0 + from * HOUR + index * 5 * MINUTE;
        return facts({ downloads: downloads(now), now, person: locked });
      });
    const PAUSED = { id: "paused", receivedAt: T0 };

    it("gives way once every one has had no new data for sixteen hours", () => {
      const one = kinds(run(readings(0, 16, () => [PAUSED])));
      expect(one.at(-2)).toBe("downloading");
      expect(one.at(-1)).toBe("locked");
      // Another that came and went meanwhile leaves the first one's hours.
      const two = kinds(
        run([
          ...readings(0, 15, () => [PAUSED]),
          ...readings(15, 16, (now) => [
            PAUSED,
            { id: "running", receivedAt: now },
          ]),
          ...readings(16, 16, () => [PAUSED]),
        ]),
      );
      expect(two.at(-2)).toBe("downloading");
      expect(two.at(-1)).toBe("locked");
    });

    it("holds for as long as data comes", () => {
      expect(
        kinds(
          run(readings(0, 40, (now) => [{ id: "running", receivedAt: now }])),
        ).at(-1),
      ).toBe("downloading");
    });

    it("holds through a night asleep, which it could get no data in", () => {
      const verdicts = kinds(
        run([
          ...readings(0, 1, () => [PAUSED]),
          ...readings(20, 20, () => [PAUSED]),
        ]),
      );
      expect(verdicts.at(-1)).toBe("downloading");
    });
  });

  it("gives way over a page nobody has put anything into for sixteen hours", () => {
    expect(
      stepIdleRestart({
        facts: facts({ pageEditedAt: T0 - 16 * HOUR, person: locked }),
        state: FRESH,
      }).verdict,
    ).toEqual({ reason: "locked", type: "restart" });
  });

  const FOCUSED = { focused: true, fullScreen: false, shown: true };
  const FULL_SCREEN = { focused: false, fullScreen: true, shown: true };
  it.each([
    [
      "focused, holds a restart back while the person is there",
      FOCUSED,
      { awayMs: 14 * MINUTE, lockedSince: undefined },
      { blocker: "focused", type: "wait" },
    ],
    [
      "focused, gives way to a screen locked for a minute",
      FOCUSED,
      { awayMs: 0, lockedSince: T0 - MINUTE },
      { reason: "locked", type: "restart" },
    ],
    [
      "focused, gives way to the person away on a Mac that never locks",
      FOCUSED,
      { awayMs: 15 * MINUTE, lockedSince: undefined },
      { reason: "away", type: "restart" },
    ],
    [
      "full screen, holds a restart back while the person is there",
      FULL_SCREEN,
      { awayMs: 14 * MINUTE, lockedSince: undefined },
      { blocker: "full-screen", type: "wait" },
    ],
    [
      "full screen, gives way to a screen locked for a minute",
      FULL_SCREEN,
      { awayMs: 0, lockedSince: T0 - MINUTE },
      { reason: "locked", type: "restart" },
    ],
    [
      "full screen, gives way to the person away",
      FULL_SCREEN,
      { awayMs: 15 * MINUTE, lockedSince: undefined },
      { reason: "away", type: "restart" },
    ],
  ] as const)("a window %s", (_, windows, person, verdict) => {
    expect(
      stepIdleRestart({ facts: facts({ person, windows }), state: FRESH })
        .verdict,
    ).toEqual(verdict);
  });

  it("waits while the person is at the computer and nothing says otherwise", () => {
    expect(stepIdleRestart({ facts: facts(), state: FRESH }).verdict)
      .toMatchInlineSnapshot(`
      {
        "blocker": "in-use",
        "type": "wait",
      }
    `);
  });

  it("allows another restart an hour after the last", () => {
    expect(
      stepIdleRestart({
        facts: facts({
          lastAutomaticRestartAt: T0 - HOUR,
          person: { awayMs: 15 * MINUTE, lockedSince: undefined },
        }),
        state: FRESH,
      }).verdict,
    ).toEqual({ reason: "away", type: "restart" });
  });
});

describe("the person stepping away", () => {
  it.each([
    [59 * SECOND, "in-use"],
    [MINUTE, "locked"],
  ] as const)("a screen locked for %i ms reads %s", (lockedFor, expected) => {
    const verdict = stepIdleRestart({
      facts: facts({
        person: { awayMs: 0, lockedSince: T0 - lockedFor },
      }),
      state: FRESH,
    }).verdict;
    expect(kinds([verdict])).toEqual([expected]);
  });

  it.each([
    [14 * MINUTE, "in-use"],
    [15 * MINUTE, "away"],
  ] as const)("no input for %i ms reads %s", (awayMs, expected) => {
    const verdict = stepIdleRestart({
      facts: facts({ person: { awayMs, lockedSince: undefined } }),
      state: FRESH,
    }).verdict;
    expect(kinds([verdict])).toEqual([expected]);
  });

  it("restarts once no window has shown for five minutes", () => {
    expect(
      kinds(
        run([
          facts({ now: T0, windows: NO_WINDOW }),
          facts({ now: T0 + 4 * MINUTE, windows: NO_WINDOW }),
          facts({ now: T0 + 5 * MINUTE, windows: NO_WINDOW }),
        ]),
      ),
    ).toEqual(["in-use", "in-use", "no-window"]);
  });

  it("starts the five minutes over when a window comes back into view", () => {
    expect(
      kinds(
        run([
          facts({ now: T0, windows: NO_WINDOW }),
          facts({ now: T0 + 4 * MINUTE }),
          facts({ now: T0 + 5 * MINUTE, windows: NO_WINDOW }),
          facts({ now: T0 + 9 * MINUTE, windows: NO_WINDOW }),
          facts({ now: T0 + 10 * MINUTE, windows: NO_WINDOW }),
        ]),
      ),
    ).toEqual(["in-use", "in-use", "in-use", "in-use", "no-window"]);
  });

  it("names the first sign: the lock before the windows before the input", () => {
    expect(
      stepIdleRestart({
        facts: facts({
          person: { awayMs: HOUR, lockedSince: T0 - HOUR },
          windows: NO_WINDOW,
        }),
        state: { ...FRESH, noWindowSince: T0 - HOUR },
      }).verdict,
    ).toEqual({ reason: "locked", type: "restart" });
  });
});

describe("the backstop", () => {
  const waited = (days: number) =>
    ({
      stagedSince: T0 - days * DAY,
      type: "ready",
      version: "2.1.0",
    }) as const;

  it("restarts in view once the update has waited three days and nothing has run for ten minutes", () => {
    expect(
      kinds(
        run([
          facts({ now: T0, update: waited(3) }),
          facts({ now: T0 + 9 * MINUTE, update: waited(3) }),
          facts({ now: T0 + 10 * MINUTE, update: waited(3) }),
        ]),
      ),
    ).toEqual(["in-use", "in-use", "backstop"]);
  });

  it("waits while the update is newer than three days", () => {
    expect(
      kinds(
        run([
          facts({ now: T0, update: waited(2.9) }),
          facts({ now: T0 + HOUR, update: waited(2.9) }),
        ]),
      ),
    ).toEqual(["in-use", "in-use"]);
  });

  it("starts the ten minutes over when a window takes focus or work starts", () => {
    const update = waited(4);
    expect(
      kinds(
        run([
          facts({ now: T0, update }),
          facts({
            now: T0 + 5 * MINUTE,
            update,
            windows: { focused: true, fullScreen: false, shown: true },
          }),
          facts({ now: T0 + 6 * MINUTE, update }),
          facts({ now: T0 + 12 * MINUTE, update, work: "busy" }),
          facts({ now: T0 + 13 * MINUTE, update }),
          facts({ now: T0 + 22 * MINUTE, update }),
          facts({ now: T0 + 23 * MINUTE, update }),
        ]),
      ),
    ).toEqual([
      "in-use",
      "focused",
      "in-use",
      "work-busy",
      "in-use",
      "in-use",
      "backstop",
    ]);
  });
});

describe("the last look before the quit", () => {
  // The last look is one more reading, with the state the countdown left.
  const ready: IdleRestartState = {
    ...FRESH,
    noWindowSince: T0 - 10 * MINUTE,
    quietSince: T0 - 10 * MINUTE,
  };

  it("restarts when nothing changed", () => {
    expect(
      stepIdleRestart({ facts: facts({ windows: NO_WINDOW }), state: ready })
        .verdict,
    ).toEqual({ reason: "no-window", type: "restart" });
  });

  it.each([
    ["work started", { work: "busy" }, "work-busy"],
    ["the agents could not be counted", { work: "unknown" }, "work-unknown"],
    [
      "a window took focus",
      { windows: { focused: true, fullScreen: false, shown: true } },
      "focused",
    ],
    ["a window came back into view", { windows: IN_VIEW }, "in-use"],
    [
      "the screen was unlocked",
      {
        person: { awayMs: 0, lockedSince: undefined },
        windows: IN_VIEW,
      },
      "in-use",
    ],
  ] satisfies [string, Partial<IdleRestartFacts>, string][])(
    "calls it off when %s",
    (_, overrides, blocker) => {
      expect(
        stepIdleRestart({
          facts: facts({ windows: NO_WINDOW, ...overrides }),
          state: ready,
        }).verdict,
      ).toEqual({ blocker, type: "wait" });
    },
  );
});

describe("attempts at one update", () => {
  it("counts attempts at one target from one running version", () => {
    const first = nextAttempts({
      attempts: undefined,
      current: "2.0.0",
      to: "2.1.0",
    });
    const second = nextAttempts({
      attempts: first,
      current: "2.0.0",
      to: "2.1.0",
    });
    expect(second).toEqual({ count: 2, from: "2.0.0", to: "2.1.0" });
    expect(
      attemptsAt({ attempts: second, current: "2.0.0", to: "2.1.0" }),
    ).toBe(IDLE_RESTART.maxAttempts);
  });

  it.each([
    ["a newer target", { current: "2.0.0", to: "2.2.0" }],
    ["a different running version", { current: "2.0.5", to: "2.1.0" }],
  ])("starts over for %s", (_, at) => {
    const attempts = { count: 2, from: "2.0.0", to: "2.1.0" };
    expect(attemptsAt({ attempts, ...at })).toBe(0);
    expect(nextAttempts({ attempts, ...at }).count).toBe(1);
  });
});

describe("how the windows are left for a restart", () => {
  const inView = { isMinimized: false, isVisible: true };
  const minimized = { isMinimized: true, isVisible: false };
  const hidden = { isMinimized: false, isVisible: false };

  it.each([
    ["no window", [], "hidden"],
    ["one in view", [inView], "front"],
    ["one minimized", [minimized], "minimized"],
    ["one hidden", [hidden], "hidden"],
    ["a minimized one in front of one in view", [minimized, inView], "front"],
    ["one minimized and one hidden", [hidden, minimized], "minimized"],
  ] as const)("with %s", (_, windows, expected) => {
    expect(relaunchViewOfWindows(windows)).toBe(expected);
  });
});

describe("coming back from a restart", () => {
  it.each([
    ["front", "darwin", false, "front"],
    ["minimized", "darwin", false, "minimized"],
    ["hidden", "darwin", false, "hidden"],
    ["hidden", "win32", false, "minimized"],
    ["hidden", "win32", true, "hidden"],
  ] as const)(
    "comes back %s on %s, keeping running behind a tray icon %s, as %s",
    (view, platform, keepsRunning, expected) => {
      expect(
        relaunchViewOf({
          keepsRunning,
          marker: { at: T0, view },
          now: T0 + MINUTE,
          platform,
        }),
      ).toBe(expected);
    },
  );

  it.each([
    ["no marker", undefined, T0],
    [
      "a marker older than five minutes",
      { at: T0, view: "hidden" },
      T0 + 6 * MINUTE,
    ],
    ["a marker from the future", { at: T0, view: "hidden" }, T0 - MINUTE],
  ] as const)("opens as usual with %s", (_, marker, now) => {
    expect(relaunchViewOf({ marker, now, platform: "darwin" })).toBeUndefined();
  });
});

describe("timings", () => {
  it("turns minutes into seconds, three days into 30 s and the hour into a minute for a test run", () => {
    expect(idleRestartTimings({ fast: true })).toMatchInlineSnapshot(`
      {
        "awakeGapMs": 300000,
        "backstopAfterMs": 30000,
        "backstopQuietMs": 10000,
        "checkTimeoutMs": 10000,
        "leftAloneMs": 30000,
        "lockedMs": 1000,
        "maxAttempts": 2,
        "noWindowMs": 5000,
        "pageAsksAgainMs": 10000,
        "personAwayMs": 15000,
        "recheckMs": 1000,
        "relaunchFreshMs": 300000,
        "spacingMs": 60000,
      }
    `);
    expect(idleRestartTimings({ fast: false })).toBe(IDLE_RESTART);
  });
});
