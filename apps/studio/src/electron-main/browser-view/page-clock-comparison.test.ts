import {
  createPageClocks,
  type MemoryLevel,
  type PageReading,
} from "@instrument-org/workspace/browser";
import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/schemas";
import ms from "ms";
import { AsyncLocalStorage } from "node:async_hooks";
import { noop } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPageClockComparison,
  DIFFERENCES_LOGGED,
  MARGIN_MS,
  READING_EVERY_MS,
  RUN_SETTLES_MS,
} from "./page-clock-comparison";

/** What one of the two processes reads of the pages. */
function facts() {
  return {
    busy: new Set<BrowserTargetId>(),
    driven: new Set<BrowserTargetId>(),
    edited: new Set<BrowserTargetId>(),
    level: "normal" as MemoryLevel,
    workedAt: new Map<BrowserTargetId, number>(),
  };
}

const page = () => browserTargetOf(StoreId.newTabId());

/**
 * The host's clocks and main's over the same guests, each with facts of its
 * own, compared: the host's acts are told as they arrive and then carried
 * out, and main's only told, as `compare-page-clocks.ts` wires them.
 */
function bothClocks() {
  const host = facts();
  const main = facts();
  const asleep = new Set<BrowserTargetId>();
  const gone = new Map<BrowserTargetId, Set<() => void>>();
  const closed: BrowserTargetId[] = [];
  const lines: string[] = [];
  const failed = vi.fn();
  /** Messages for a held host, until it goes on. */
  let held: (() => void)[] | undefined;
  /** Whether the host gets to the sleeps it owes. */
  let sleeps = true;

  const clocksOf = (
    side: ReturnType<typeof facts>,
    acts: {
      discard: (id: BrowserTargetId) => void;
      sleep: (id: BrowserTargetId) => void;
    },
  ) =>
    createPageClocks({
      browser: {
        isGuestAsleep: (id) => asleep.has(id),
        isGuestBusy: (id) => side.busy.has(id),
        isGuestEdited: (id) => side.edited.has(id),
        isGuestPopup: () => false,
        memoryLevel: () => {
          if (side === host) {
            comparison.hostReadLevel(side.level);
          }
          return Promise.resolve(side.level);
        },
      },
      isDrivenByWorkingAgent: (id) => side.driven.has(id),
      lastAgentCommandAt: (id) => side.workedAt.get(id),
      log: { info: noop, warn: noop },
      onDestroyed: (id, listener) => {
        const listeners = gone.get(id) ?? new Set();
        listeners.add(listener);
        gone.set(id, listeners);
        return () => listeners.delete(listener);
      },
      ...acts,
    });

  const startHost = () =>
    clocksOf(host, {
      discard: (id) => {
        comparison.hostActs("close", id);
        closed.push(id);
        for (const listener of gone.get(id) ?? []) {
          listener();
        }
        gone.delete(id);
      },
      sleep: (id) => {
        if (sleeps) {
          comparison.hostActs("sleep", id);
          asleep.add(id);
        }
      },
    });

  const mainClocks = clocksOf(main, {
    discard: (id) => comparison.mainActs("close", id),
    sleep: (id) => comparison.mainActs("sleep", id),
  });
  const ask = vi.fn(
    () =>
      new Promise<PageReading>((resolve) => {
        toHost(() => resolve(hostClocks.reading()));
      }),
  );
  const comparison = createPageClockComparison({
    ask,
    failed,
    log: (line) => lines.push(line),
    read: mainClocks.reading,
  });
  let hostClocks = startHost();
  const toHost = (message: () => void) => {
    if (held) {
      held.push(message);
    } else {
      message();
    }
  };

  return {
    ask,
    asleep,
    closed,
    comparison,
    failed,
    host,
    lines,
    main,
    mainClocks,
    /** Both hear the same of a page. */
    both: (tell: (side: ReturnType<typeof facts>) => void) => {
      tell(host);
      tell(main);
    },
    differences: () =>
      lines.filter((line) => line.startsWith("page clocks differ ")),
    /** Ends the host and starts it again, as main does after a crash: it is told every guest again. */
    crash: () => {
      hostClocks.stop();
      comparison.hostEnded();
      hostClocks = startHost();
      for (const id of gone.keys()) {
        hostClocks.register(id);
      }
      comparison.hostStarted();
    },
    /** The host answers nothing, and hears what it was told once it goes on. */
    hold: () => {
      held = [];
      return () => {
        const messages = held ?? [];
        held = undefined;
        for (const message of messages) {
          message();
        }
      };
    },
    open: (id: BrowserTargetId) => {
      toHost(() => hostClocks.register(id));
      mainClocks.register(id);
    },
    show: (id: BrowserTargetId, { only }: { only?: "host" | "main" } = {}) => {
      if (only !== "main") {
        toHost(() => hostClocks.acquireVisible(id));
      }
      if (only !== "host") {
        asleep.delete(id);
        mainClocks.acquireVisible(id);
      }
    },
    hide: (id: BrowserTargetId, { only }: { only?: "host" | "main" } = {}) => {
      if (only !== "main") {
        toHost(() => hostClocks.releaseVisible(id));
      }
      if (only !== "host") {
        mainClocks.releaseVisible(id);
      }
    },
    /** An agent sends the page a command, which the sides given hear. */
    work: (id: BrowserTargetId, sides: ("host" | "main")[]) => {
      if (sides.includes("host")) {
        host.workedAt.set(id, Date.now());
        hostClocks.agentCommand(id);
      }
      if (sides.includes("main")) {
        main.workedAt.set(id, Date.now());
        mainClocks.agentCommand(id);
      }
    },
    stopSleeping: () => {
      sleeps = false;
    },
    /** What was counted so far, summed over the lines of totals as a reader of the log would. */
    totals: () => {
      comparison.logTotals();
      const sums = new Map<string, number>();
      for (const line of lines) {
        if (line.startsWith("page clocks compared ")) {
          for (const [, name = "", count] of line.matchAll(/(\w+)=(\d+)/g)) {
            const sum = sums.get(name) ?? 0;
            sums.set(
              name,
              name === "longest"
                ? Math.max(sum, Number(count))
                : sum + Number(count),
            );
          }
        }
      }
      return Object.fromEntries(sums);
    },
  };
}

/** Both clocks, past the time a run of the host takes to settle. */
async function settled() {
  const clocks = bothClocks();
  clocks.comparison.hostStarted();
  await vi.advanceTimersByTimeAsync(RUN_SETTLES_MS + 1);
  return clocks;
}

const pass = (duration: number) => vi.advanceTimersByTimeAsync(duration);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("what the two agree on", () => {
  it("is counted, for every page put to sleep, closed and read", async () => {
    const { both, closed, comparison, hide, lines, open, show } =
      await settled();
    const seen = page();
    const unseen = page();
    const typedIn = page();
    show(seen);
    for (const id of [seen, unseen, typedIn]) {
      open(id);
    }
    both(({ edited }) => edited.add(typedIn));
    hide(seen);

    await pass(ms("5 minutes"));
    comparison.logTotals();
    expect(lines).toMatchInlineSnapshot(`
      [
        "page clocks compared sleeps=3 closes=0 pages=15 timing=0 longest=0ms unheard=0 held=0 differs=0 readings=5/5",
      ]
    `);

    lines.length = 0;
    await pass(ms("8 hours"));
    expect(closed).toEqual([unseen, seen]);
    expect(lines.join("\n")).not.toContain("differ ");
    expect(
      lines.flatMap((line) => /closes=(\d+)/.exec(line)?.[1] ?? []).map(Number),
    ).toContain(1);
  });

  it("is timing where the host hears of it later than main, within the margin", async () => {
    const { differences, hide, open, show, totals } = await settled();
    const id = page();
    show(id);
    open(id);
    hide(id, { only: "main" });
    await pass(MARGIN_MS * 0.8);
    hide(id, { only: "host" });

    await pass(ms("3 minutes"));

    expect(differences()).toEqual([]);
    expect(totals()).toMatchObject({ longest: 800, sleeps: 1 });
  });

  it("is timing where the host's copy of what main reads lags it", async () => {
    const { both, differences, host, open, totals } = await settled();
    const id = page();
    both(({ busy }) => busy.add(id));
    open(id);
    await pass(ms("54 seconds"));
    // The page's sound ends: main reads it at once, the host seconds later,
    // and looks again a round later.
    both(({ busy }) => busy.delete(id));
    host.busy.add(id);
    await pass(ms("5 seconds"));
    host.busy.delete(id);
    await pass(ms("3 minutes"));

    expect(differences()).toEqual([]);
    expect(totals()).toMatchObject({ differs: 0, sleeps: 1 });
  });
});

describe("a real difference", () => {
  it("is logged once where only main hears that a page is shown", async () => {
    const { differences, open, show, totals } = await settled();
    const id = page();
    open(id);
    show(id, { only: "main" });

    await pass(ms("5 minutes"));

    expect(differences()).toEqual([
      expect.stringMatching(
        new RegExp(
          `^page clocks differ targetId=${id} on=shown during=sleep host=\\[state=asleep .*\\] main=\\[state=drawn .*\\] level=normal/normal$`,
        ),
      ),
    ]);
    expect(totals()).toMatchObject({ differs: 1 });
  });

  it("is logged at once where the host closes a page main reads something typed into", async () => {
    const { closed, differences, main, open } = await settled();
    const id = page();
    open(id);
    await pass(ms("239 minutes"));
    // Too late for a reading to find it first.
    main.edited.add(id);
    await pass(ms("4 hours") - ms("239 minutes"));

    expect(closed).toEqual([id]);
    expect(differences()).toHaveLength(1);
    expect(differences()[0]).toContain("on=edited during=close host=[none]");
  });

  it("is what an agent did that only one of the two heard of", async () => {
    const { differences, open, work } = await settled();
    const id = page();
    work(id, ["host", "main"]);
    open(id);
    await pass(ms("2 seconds"));
    work(id, ["main"]);

    // The host puts it to sleep two seconds before main would.
    await pass(ms("10 seconds"));

    expect(differences()).toHaveLength(1);
    expect(differences()[0]).toMatch(/on=agent during=sleep .*quiet=/);
  });

  it("is a sleep the host never gets to, though it reads the page as main does", async () => {
    const { differences, open, stopSleeping } = await settled();
    stopSleeping();
    const id = page();
    open(id);

    await pass(ms("30 seconds"));

    expect(differences()).toEqual([
      expect.stringContaining(`targetId=${id} on=late during=sleep`),
    ]);
  });

  it("is a memory level the two go on reading apart, and not one read a minute later", async () => {
    const { differences, host, main, open } = await settled();
    open(page());
    main.level = "low";
    await pass(ms("50 seconds"));
    host.level = "low";
    await pass(ms("5 minutes"));
    expect(differences()).toEqual([]);

    main.level = "critical";
    await pass(ms("3 minutes"));
    expect(differences()).toEqual([
      expect.stringMatching(/targetId=none on=level .* level=low\/critical$/),
    ]);
  });

  it("is another page closed for critical memory than the one hidden longest", async () => {
    const { both, closed, differences, main, open } = await settled();
    const [oldest, older] = [page(), page()];
    open(oldest);
    await pass(ms("1 minute"));
    open(older);
    // An agent works in the oldest, which main never hears.
    both(({ driven }) => driven.add(oldest));
    await pass(ms("11 minutes"));
    main.driven.delete(oldest);
    both((side) => {
      side.level = "critical";
    });
    await pass(ms("1 minute"));

    expect(closed[0]).toBe(older);
    expect(differences().join("\n")).toContain("on=order during=close");
  });
});

describe("a host that ends or stops for a while", () => {
  it("is not told apart from main over what it could not have heard", async () => {
    const { closed, crash, differences, hide, open, show, totals, work } =
      await settled();
    const seen = page();
    const worked = page();
    show(seen);
    open(seen);
    open(worked);
    hide(seen);
    await pass(ms("2 hours"));
    work(worked, ["host", "main"]);
    crash();

    // The run that ended saw the page; the one after closes it on the
    // shorter clock, counted from its own start.
    await pass(ms("4 hours") + ms("1 minute"));

    expect(closed).toContain(seen);
    expect(closed).toContain(worked);
    expect(differences()).toEqual([]);
    expect(totals().unheard).toBeGreaterThan(0);
  });

  it("is not told apart over pages left and shown while it was held", async () => {
    const { differences, hide, hold, open, show, totals } = await settled();
    const left = page();
    const shown = page();
    show(left);
    open(left);
    open(shown);
    await pass(ms("40 seconds"));
    const goOn = hold();
    await pass(ms("5 seconds"));
    hide(left);
    show(shown);
    await pass(ms("30 seconds"));
    goOn();

    await pass(ms("10 minutes"));

    expect(differences()).toEqual([]);
    expect(totals()).toMatchObject({ differs: 0, held: 1 });
  });

  it("is asked nothing while it is down", async () => {
    const { ask, comparison, open } = await settled();
    open(page());
    comparison.hostEnded();
    await pass(READING_EVERY_MS * 5);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("what the comparison costs the browser", () => {
  it("logs so many differences and only counts the rest", async () => {
    const { lines, open, show, totals } = await settled();
    const ids = Array.from({ length: DIFFERENCES_LOGGED + 20 }, page);
    for (const id of ids) {
      open(id);
      show(id, { only: "main" });
    }
    await pass(ms("5 minutes"));

    expect(lines).toHaveLength(DIFFERENCES_LOGGED + 1);
    expect(totals()).toMatchObject({ differs: ids.length });
  });

  it("tells of its own first failure, and lets the host's act go on", async () => {
    const { failed, mainClocks } = bothClocks();
    const comparison = createPageClockComparison({
      ask: () => Promise.resolve(mainClocks.reading()),
      failed,
      log: noop,
      read: () => {
        throw new Error("No reading");
      },
    });
    comparison.hostStarted();
    await pass(RUN_SETTLES_MS);

    expect(() => {
      comparison.hostActs("sleep", page());
      comparison.mainActs("close", page());
    }).not.toThrow();
    expect(failed).toHaveBeenCalledOnce();
  });

  it("sets the timer it asks the host from outside the call that brought the act", async () => {
    const { comparison, main, open } = await settled();
    const id = page();
    main.busy.add(id);
    open(id);
    // Fake timers run their callbacks in the context of the test, so the
    // context is read where the timer is set, which a real one keeps.
    const call = new AsyncLocalStorage<string>();
    const setIn: (string | undefined)[] = [];
    const set = globalThis.setTimeout;
    const setting = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((...args) => {
        setIn.push(call.getStore());
        return set(...args);
      });
    call.run("the host's sleepGuest", () => {
      comparison.hostActs("sleep", id);
    });
    setting.mockRestore();

    expect(setIn).toEqual([undefined]);
  });
});
