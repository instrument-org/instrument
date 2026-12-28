import ms from "ms";
import { noop } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreId } from "../schemas/store-id";
import { type BrowserTargetId, browserTargetOf } from "../types";
import {
  createPageClocks,
  DISCARD_CHECK_MS,
  MEMORY_RECHECK_MS,
  type PageClocksInput,
} from "./page-clocks";
import {
  AGENT_PROTECTION_MS,
  DRIVEN_SLEEP_AFTER_MS,
  LOW_MEMORY_SEEN_TAB_DISCARD_MS,
  LOW_MEMORY_UNSEEN_TAB_DISCARD_MS,
  MEMORY_PROTECTION_MS,
  type MemoryLevel,
  SEEN_TAB_DISCARD_MS,
  SLEEP_AFTER_MS,
  SLEEP_RECHECK_MS,
  UNSEEN_TAB_DISCARD_MS,
} from "./page-lifetime";

/** Guests that live until closed, with the closes and sleeps they were asked for. */
function makeGuests() {
  const destroyed = new Map<BrowserTargetId, () => void>();
  const busy = new Set<BrowserTargetId>();
  const closed: BrowserTargetId[] = [];
  const asleep = new Set<BrowserTargetId>();
  const edited = new Set<BrowserTargetId>();
  const popups = new Set<BrowserTargetId>();
  const slept: BrowserTargetId[] = [];
  const commandAt = new Map<BrowserTargetId, number>();
  const browser: PageClocksInput["browser"] = {
    isGuestAsleep: (targetId) => asleep.has(targetId),
    isGuestBusy: (targetId) => busy.has(targetId),
    isGuestEdited: (targetId) => edited.has(targetId),
    isGuestPopup: (targetId) => popups.has(targetId),
  };
  const input: PageClocksInput = {
    browser,
    discard: (targetId) => {
      closed.push(targetId);
      destroyed.get(targetId)?.();
    },
    isDrivenByWorkingAgent: (targetId) => driven.has(targetId),
    lastAgentCommandAt: (targetId) => commandAt.get(targetId),
    log: console,
    now: () => clock,
    onDestroyed: (targetId, listener) => {
      destroyed.set(targetId, listener);
      return () => {
        destroyed.delete(targetId);
      };
    },
    sleep: (targetId) => {
      slept.push(targetId);
      asleep.add(targetId);
    },
  };
  return {
    asleep,
    browser,
    busy,
    closed,
    commandAt,
    edited,
    input,
    popups,
    slept,
    /** The guest goes on its own: its tab closed, or its renderer crashed. */
    destroy: (targetId: BrowserTargetId) => destroyed.get(targetId)?.(),
  };
}

let clock = 0;
let driven = new Set<BrowserTargetId>();
let stop: () => void = noop;

function start(guests = makeGuests()) {
  const clocks = createPageClocks(guests.input);
  stop = clocks.stop;
  return {
    ...guests,
    ...clocks,
    /** An agent sends the page a command. */
    command: (targetId: BrowserTargetId) => {
      guests.commandAt.set(targetId, Date.now());
      clocks.agentCommand(targetId);
    },
  };
}

/** Lets time pass, the way both clocks see it, with every check it brings. */
async function pass(duration: number) {
  clock += duration;
  await vi.advanceTimersByTimeAsync(duration);
}

const tab = () => browserTargetOf(StoreId.newTabId());

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  driven = new Set();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createPageClocks", () => {
  it("keeps a page for as long as it is drawn", async () => {
    const { acquireVisible, closed, register } = start();
    const page = tab();
    acquireVisible(page);
    register(page);

    await pass(SEEN_TAB_DISCARD_MS * 3);

    expect(closed).toEqual([]);
  });

  it("discards a page the person saw once it has been off screen for the seen clock", async () => {
    const { acquireVisible, closed, register, releaseVisible } = start();
    const page = tab();
    acquireVisible(page);
    register(page);
    releaseVisible(page);

    await pass(SEEN_TAB_DISCARD_MS - DISCARD_CHECK_MS);
    expect(closed).toEqual([]);

    await pass(DISCARD_CHECK_MS);
    expect(closed).toEqual([page]);
  });

  it("discards a page only an agent opened, never shown, on the shorter clock", async () => {
    const { closed, register } = start();
    const page = tab();
    register(page);

    await pass(UNSEEN_TAB_DISCARD_MS);

    expect(closed).toEqual([page]);
  });

  it("counts the clock from when the page last left the screen", async () => {
    const { acquireVisible, closed, register, releaseVisible } = start();
    const page = tab();
    register(page);
    await pass(UNSEEN_TAB_DISCARD_MS / 2);
    acquireVisible(page);
    releaseVisible(page);

    // Seen now, so the long clock, from the moment it was hidden again.
    await pass(UNSEEN_TAB_DISCARD_MS);
    expect(closed).toEqual([]);
    await pass(SEEN_TAB_DISCARD_MS - UNSEEN_TAB_DISCARD_MS);
    expect(closed).toEqual([page]);
  });

  it("keeps a page drawn in two places while one of them is left", async () => {
    const { acquireVisible, closed, register, releaseVisible } = start();
    const page = tab();
    register(page);
    acquireVisible(page);
    acquireVisible(page);
    releaseVisible(page);

    await pass(SEEN_TAB_DISCARD_MS * 2);

    expect(closed).toEqual([]);
  });

  it("keeps a page an agent sent a command to in the last ten minutes", async () => {
    const { closed, command, register } = start();
    const page = tab();
    register(page);
    await pass(UNSEEN_TAB_DISCARD_MS - AGENT_PROTECTION_MS / 2);
    command(page);

    await pass(AGENT_PROTECTION_MS / 2);
    expect(closed).toEqual([]);

    await pass(AGENT_PROTECTION_MS);
    expect(closed).toEqual([page]);
  });

  it("keeps a page a working agent drives, and lets it go once the agent is done", async () => {
    const { closed, register } = start();
    const page = tab();
    driven.add(page);
    register(page);

    await pass(SEEN_TAB_DISCARD_MS);
    expect(closed).toEqual([]);

    driven.delete(page);
    await pass(DISCARD_CHECK_MS);
    expect(closed).toEqual([page]);
  });

  it("keeps a page whose guest is busy", async () => {
    const { busy, closed, register } = start();
    const page = tab();
    busy.add(page);
    register(page);

    await pass(SEEN_TAB_DISCARD_MS);
    expect(closed).toEqual([]);

    busy.delete(page);
    await pass(DISCARD_CHECK_MS);
    expect(closed).toEqual([page]);
  });

  it("keeps a page a person entered something into, asleep, until it loads another document", async () => {
    const {
      acquireVisible,
      closed,
      edited,
      lifetime,
      register,
      releaseVisible,
      slept,
    } = start();
    const page = tab();
    acquireVisible(page);
    register(page);
    edited.add(page);
    releaseVisible(page);

    await pass(SEEN_TAB_DISCARD_MS * 3);
    expect(closed).toEqual([]);
    expect(slept).toContain(page);
    expect(lifetime(page)?.unloadsInMs).toBeNull();

    edited.delete(page);
    await pass(DISCARD_CHECK_MS);
    expect(closed).toEqual([page]);
  });

  it("keeps a page's popup past its clock, asleep again after each command", async () => {
    const guests = makeGuests();
    const { browser, closed, popups } = guests;
    let level: MemoryLevel = "normal";
    browser.memoryLevel = () => Promise.resolve(level);
    const { asleep, command, lifetime, register } = start(guests);
    const page = tab();
    popups.add(page);
    register(page);
    await pass(SEEN_TAB_DISCARD_MS);
    level = "critical";
    await pass(DISCARD_CHECK_MS);
    expect(lifetime(page)?.unloadsInMs).toBeNull();

    // Main wakes it for the command.
    asleep.delete(page);
    command(page);
    await pass(SLEEP_AFTER_MS);

    expect(closed).toEqual([]);
    expect(asleep).toContain(page);
  });

  it("discards only the pages whose clocks ran out", async () => {
    const { acquireVisible, closed, register } = start();
    const old = tab();
    const shown = tab();
    register(old);
    acquireVisible(shown);
    register(shown);

    await pass(UNSEEN_TAB_DISCARD_MS);

    expect(closed).toEqual([old]);
  });

  it("keeps a page still drawn when its guest goes and comes back", async () => {
    const { acquireVisible, closed, destroy, register } = start();
    const page = tab();
    acquireVisible(page);
    register(page);
    destroy(page);
    register(page);

    await pass(SEEN_TAB_DISCARD_MS * 2);

    expect(closed).toEqual([]);
  });

  it("asks again for a page main kept, shown again as it was asked for", async () => {
    const guests = makeGuests();
    const asked = vi.fn();
    guests.input.discard = asked;
    const { acquireVisible, register, releaseVisible } = start(guests);
    const page = tab();
    register(page);
    await pass(UNSEEN_TAB_DISCARD_MS + SLEEP_RECHECK_MS);
    expect(asked).toHaveBeenCalledOnce();

    acquireVisible(page);
    releaseVisible(page);
    await pass(SEEN_TAB_DISCARD_MS + SLEEP_RECHECK_MS);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("asks for a discard once, however long the guest takes to go", async () => {
    const guests = makeGuests();
    guests.input.discard = (targetId) => {
      guests.closed.push(targetId);
    };
    const { closed, register } = start(guests);
    const page = tab();
    register(page);

    await pass(UNSEEN_TAB_DISCARD_MS + DISCARD_CHECK_MS * 3);

    expect(closed).toEqual([page]);
  });

  describe("sleep", () => {
    it("puts a page to sleep once it has been off screen for a few seconds", async () => {
      const { register, slept } = start();
      const page = tab();
      register(page);

      await pass(SLEEP_AFTER_MS - 1);
      expect(slept).toEqual([]);

      await pass(1);
      expect(slept).toEqual([page]);
    });

    it("never puts a drawn page to sleep", async () => {
      const { acquireVisible, register, slept } = start();
      const page = tab();
      acquireVisible(page);
      register(page);

      await pass(DRIVEN_SLEEP_AFTER_MS * 2);

      expect(slept).toEqual([]);
    });

    it("counts from when the page last left the screen", async () => {
      const { acquireVisible, register, releaseVisible, slept } = start();
      const page = tab();
      register(page);
      await pass(SLEEP_AFTER_MS - 1);
      acquireVisible(page);
      await pass(SLEEP_AFTER_MS * 4);
      releaseVisible(page);

      await pass(SLEEP_AFTER_MS - 1);
      expect(slept).toEqual([]);
      await pass(1);
      expect(slept).toEqual([page]);
    });

    it("counts from an agent's last command when that came later", async () => {
      const { command, register, slept } = start();
      const page = tab();
      register(page);
      await pass(SLEEP_AFTER_MS - 1);
      command(page);

      await pass(SLEEP_AFTER_MS - 1);
      expect(slept).toEqual([]);
      await pass(1);
      expect(slept).toEqual([page]);
    });

    it("lets a working agent's tab sleep only once the agent has left it alone for minutes", async () => {
      const { command, register, slept } = start();
      const page = tab();
      driven.add(page);
      register(page);
      command(page);

      await pass(DRIVEN_SLEEP_AFTER_MS - SLEEP_RECHECK_MS);
      expect(slept).toEqual([]);

      await pass(SLEEP_RECHECK_MS);
      expect(slept).toEqual([page]);
    });

    it("keeps a working agent's tab awake while it sends commands", async () => {
      const { command, register, slept } = start();
      const page = tab();
      driven.add(page);
      register(page);
      for (let minute = 0; minute < 5; minute += 1) {
        command(page);
        await pass(DRIVEN_SLEEP_AFTER_MS / 2);
      }
      expect(slept).toEqual([]);

      // The turn ends: the short wait applies again.
      driven.delete(page);
      await pass(SLEEP_RECHECK_MS);
      expect(slept).toEqual([page]);
    });

    it("keeps a busy page awake", async () => {
      const { busy, register, slept } = start();
      const page = tab();
      busy.add(page);
      register(page);

      await pass(DRIVEN_SLEEP_AFTER_MS * 2);
      expect(slept).toEqual([]);

      busy.delete(page);
      await pass(SLEEP_RECHECK_MS);
      expect(slept).toEqual([page]);
    });

    it("asks once while the page stays asleep, and again once it was woken", async () => {
      const { asleep, register, slept } = start();
      const page = tab();
      register(page);

      await pass(SLEEP_AFTER_MS + SLEEP_RECHECK_MS * 3);
      expect(slept).toEqual([page]);

      // The window showed it and hid it again: it slept once more.
      asleep.delete(page);
      await pass(SLEEP_RECHECK_MS);
      expect(slept).toEqual([page, page]);
    });

    it("puts a page woken by a command back to sleep once it is quiet again", async () => {
      const { asleep, command, register, slept } = start();
      const page = tab();
      register(page);
      await pass(SLEEP_AFTER_MS);
      expect(slept).toEqual([page]);

      asleep.delete(page);
      command(page);
      await pass(SLEEP_AFTER_MS - 1);
      expect(slept).toEqual([page]);
      await pass(1);
      expect(slept).toEqual([page, page]);
    });
  });

  describe("lifetime", () => {
    it("says how long a hidden page has before it is unloaded", async () => {
      const { lifetime, register } = start();
      const page = tab();
      register(page);
      await pass(ms("5 minutes"));

      expect(lifetime(page)).toEqual({
        drawn: false,
        hiddenForMs: ms("5 minutes"),
        unloadsInMs: UNSEEN_TAB_DISCARD_MS - ms("5 minutes"),
      });
    });

    it("counts an agent's recent command as protection", async () => {
      const { command, lifetime, register } = start();
      const page = tab();
      register(page);
      await pass(UNSEEN_TAB_DISCARD_MS - ms("1 minute"));
      command(page);

      expect(lifetime(page)?.unloadsInMs).toBe(AGENT_PROTECTION_MS);
    });

    it("says a drawn page is drawn", () => {
      const { acquireVisible, lifetime, register } = start();
      const page = tab();
      acquireVisible(page);
      register(page);

      expect(lifetime(page)).toEqual({
        drawn: true,
        hiddenForMs: null,
        unloadsInMs: null,
      });
    });
  });
});

describe("memory pressure", () => {
  it("closes pages out of sight while memory is short, the one hidden longest first", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "info").mockImplementation((line: string) => {
      lines.push(line);
    });
    let level: MemoryLevel = "normal";
    const guests = makeGuests();
    const { browser, closed, edited } = guests;
    browser.memoryLevel = () => Promise.resolve(level);
    browser.pageTabCount = () => 7;
    // Main refuses this one page sleep, as it does a page in full screen.
    const awake = tab();
    const { sleep } = guests.input;
    guests.input.sleep = (targetId) => {
      if (targetId !== awake) {
        sleep(targetId);
      }
    };
    const { acquireVisible, register, releaseVisible } = start(guests);
    const names = new Map<BrowserTargetId, string>();
    const seenThenHidden = (name: string, page = tab()) => {
      names.set(page, name);
      acquireVisible(page);
      register(page);
      releaseVisible(page);
      return page;
    };
    const closedNames = () => closed.map((page) => names.get(page));

    const oldest = seenThenHidden("oldest");
    await pass(ms("10 minutes"));
    seenThenHidden("older");
    await pass(ms("10 minutes"));
    seenThenHidden("awake", awake);
    edited.add(seenThenHidden("typed in"));
    const drawn = tab();
    names.set(drawn, "drawn");
    acquireVisible(drawn);
    register(drawn);
    await pass(ms("5 minutes"));
    expect(closedNames()).toEqual([]);

    // Low closes nothing yet: no page has been out of sight its low memory clock.
    level = "low";
    await pass(DISCARD_CHECK_MS + MEMORY_RECHECK_MS * 3);
    expect(closedNames()).toEqual([]);

    // Critical: one page out of sight 10 min or more each reading, awake or
    // asleep, until none is left that nothing keeps.
    level = "critical";
    await pass(MEMORY_RECHECK_MS);
    expect(closedNames()).toEqual(["oldest"]);
    await pass(MEMORY_RECHECK_MS);
    expect(closedNames()).toEqual(["oldest", "older"]);
    await pass(MEMORY_RECHECK_MS * 3);
    expect(closedNames()).toEqual(["oldest", "older"]);

    // Shown again, the oldest comes back with a fresh guest, drawn.
    acquireVisible(oldest);
    register(oldest);

    // The page still awake goes once it has been out of sight 10 min.
    await pass(ms("4 minutes"));
    expect(closedNames()).toEqual(["oldest", "older", "awake"]);

    level = "normal";
    await pass(MEMORY_RECHECK_MS + DISCARD_CHECK_MS * 3);
    expect(closedNames()).toEqual(["oldest", "older", "awake"]);

    expect(
      lines.map((line) =>
        line.replace(
          /targetId=(\S+)/,
          (_, id: BrowserTargetId) => `page=${names.get(id)}`,
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        "memory pressure normal -> low",
        "memory pressure low -> critical",
        "page discarded page=oldest reason=memory-critical level=critical state=asleep seen=true hiddenFor=1580s pageTabs=7 guests=4 asleep=2",
        "page discarded page=older reason=memory-critical level=critical state=asleep seen=true hiddenFor=985s pageTabs=7 guests=3 asleep=1",
        "page restored page=oldest reason=memory-critical discardedFor=20s shown=true pageTabs=7 guests=3 asleep=1",
        "page discarded page=awake reason=memory-critical level=critical state=hidden seen=true hiddenFor=640s pageTabs=7 guests=3 asleep=2",
        "memory pressure critical -> normal",
      ]
    `);
  });

  it("discards pages on the shorter clocks while memory is low, and logs each discard and return", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "info").mockImplementation((line: string) => {
      lines.push(line);
    });
    let level: MemoryLevel = "normal";
    const guests = makeGuests();
    const { browser, closed, edited } = guests;
    browser.memoryLevel = () => Promise.resolve(level);
    browser.pageTabCount = () => 5;
    const { acquireVisible, register, releaseVisible } = start(guests);
    const names = new Map<BrowserTargetId, string>();
    const named = (name: string) => {
      const page = tab();
      names.set(page, name);
      return page;
    };
    const closedNames = () => closed.map((page) => names.get(page));

    const seen = named("seen");
    acquireVisible(seen);
    register(seen);
    releaseVisible(seen);
    const unseen = named("unseen");
    register(unseen);
    const typedIn = named("typed in");
    register(typedIn);
    edited.add(typedIn);

    // At normal memory both clocks are hours long.
    await pass(LOW_MEMORY_SEEN_TAB_DISCARD_MS + DISCARD_CHECK_MS);
    expect(closedNames()).toEqual([]);

    // Low memory brings in the shorter clocks as soon as it is read.
    level = "low";
    await pass(DISCARD_CHECK_MS + 1);
    expect(closedNames()).toEqual(["seen", "unseen"]);

    // Shown again, a page comes back with a fresh guest.
    acquireVisible(seen);
    register(seen);
    releaseVisible(seen);
    level = "normal";
    await pass(LOW_MEMORY_SEEN_TAB_DISCARD_MS + DISCARD_CHECK_MS);
    expect(closedNames()).toEqual(["seen", "unseen"]);

    // An agent brings back the other, out of sight; its clock is 4 h.
    register(unseen);
    await pass(UNSEEN_TAB_DISCARD_MS - LOW_MEMORY_UNSEEN_TAB_DISCARD_MS);
    expect(closedNames()).toEqual(["seen", "unseen"]);
    await pass(LOW_MEMORY_UNSEEN_TAB_DISCARD_MS);
    expect(closedNames()).toEqual(["seen", "unseen", "unseen"]);

    expect(
      lines.map((line) =>
        line.replace(
          /targetId=(\S+)/,
          (_, id: BrowserTargetId) => `page=${names.get(id)}`,
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        "memory pressure normal -> low",
        "page discarded page=seen reason=memory-low level=low state=asleep seen=true hiddenFor=3720s pageTabs=5 guests=2 asleep=2",
        "page discarded page=unseen reason=memory-low level=low state=asleep seen=false hiddenFor=3720s pageTabs=5 guests=1 asleep=1",
        "page restored page=seen reason=memory-low discardedFor=0s shown=true pageTabs=5 guests=1 asleep=1",
        "memory pressure low -> normal",
        "page restored page=unseen reason=memory-low discardedFor=3660s shown=false pageTabs=5 guests=2 asleep=2",
        "page discarded page=unseen reason=clock-unseen level=normal state=asleep seen=false hiddenFor=14400s pageTabs=5 guests=2 asleep=2",
      ]
    `);
  });

  it("keeps the last level through a reading that fails", async () => {
    vi.spyOn(console, "info").mockImplementation(noop);
    vi.spyOn(console, "warn").mockImplementation(noop);
    // One reading a minute while normal, so the critical one comes at 10 min.
    const readings: (MemoryLevel | Error)[] = [
      ...Array.from({ length: 9 }, (): MemoryLevel => "normal"),
      "critical",
      new Error("no sysctl"),
    ];
    const guests = makeGuests();
    const { browser, closed } = guests;
    browser.memoryLevel = () => {
      const next = readings.shift() ?? "normal";
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve(next);
    };
    const { register } = start(guests);
    const first = tab();
    const second = tab();
    register(first);
    await pass(ms("1 second"));
    register(second);
    await pass(MEMORY_PROTECTION_MS - ms("1 second"));
    expect(closed).toEqual([first]);

    await pass(MEMORY_RECHECK_MS);
    expect(closed).toEqual([first, second]);
  });
});
