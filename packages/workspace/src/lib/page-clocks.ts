import ms from "ms";
import { noop, sift } from "radashi";

import { type BrowserConfig, type BrowserTargetId } from "../types";
import {
  AGENT_PROTECTION_MS,
  clockMs,
  type MemoryLevel,
  nextLookInMs,
  nextPageState,
  type PageEvent,
  type PageFacts,
  type PageState,
  pagesToClose,
  SLEEP_AFTER_MS,
} from "./page-lifetime";

/**
 * How often the system's memory level is read while it is normal, the check
 * that closes pages before their clocks run out.
 */
export const DISCARD_CHECK_MS = ms("1 minute");

/** How often the memory level is read while it is not normal; each critical reading closes one page. */
export const MEMORY_RECHECK_MS = ms("5 seconds");

/** How many discarded pages are remembered, for the line logged when one comes back. */
const DISCARDS_KEPT = 1000;

/**
 * Why a page was discarded: its clock ran out at normal memory, seen or
 * never seen; the shorter clock of low or critical memory ran out; or a
 * critical reading closed it.
 */
type DiscardReason =
  | "clock-seen"
  | "clock-unseen"
  | "memory-critical"
  | "memory-low";

/** What the clocks know of a tab's page: whether it is drawn, and how long it has left. */
export interface TabLifetime {
  /** Whether a page of the window draws it. */
  drawn: boolean;
  /** How long it has been off screen, or null while drawn. */
  hiddenForMs: null | number;
  /**
   * How long before its page is unloaded unless it is used, or null while
   * drawn, while it holds something a person entered and for a page's popup.
   */
  unloadsInMs: null | number;
}

/** Where every page stands, and what is true of it, at one moment. */
export interface PageReading {
  /** The memory level the clocks go by, as last read. */
  level: MemoryLevel;
  pages: {
    /** Of a drawn page, `hiddenForMs` is 0. */
    facts: PageFacts;
    state: PageState;
    targetId: BrowserTargetId;
  }[];
}

export interface PageClocksInput {
  /** What is true of each page, from where the browser keeps it, read when asked. */
  browser: Pick<
    BrowserConfig,
    | "isGuestAsleep"
    | "isGuestBusy"
    | "isGuestEdited"
    | "isGuestPopup"
    | "memoryLevel"
    | "pageTabCount"
  >;
  /** Carries out a close: the page's guest goes and its tab stays. */
  discard: (targetId: BrowserTargetId) => void;
  /** Whether an agent that is working right now drives the tab: a task, or the chat's own conversation. */
  isDrivenByWorkingAgent: (targetId: BrowserTargetId) => boolean;
  /** When an agent last sent the page a command, in ms since the epoch; undefined when none has since launch. */
  lastAgentCommandAt: (targetId: BrowserTargetId) => number | undefined;
  /** Where each discard, each discarded page that comes back, and each change of the memory level is logged. */
  log: Pick<Console, "info" | "warn">;
  /** A clock that stops while the computer sleeps, so a night asleep is not hours out of sight. */
  now?: () => number;
  /** Calls `listener` once the page's guest is destroyed, at once for a page with none; answers what stops it. */
  onDestroyed: (targetId: BrowserTargetId, listener: () => void) => () => void;
  /** Carries out a sleep. */
  sleep: (targetId: BrowserTargetId) => void;
}

/** The clocks of every page followed (`createPageClocks`). */
export interface PageClocks {
  /** A page is drawn: the tab up in its group, a page beside a chat, in a draft's band, or Quick Look. Each call is one hold, let go by `releaseVisible`. */
  acquireVisible: (targetId: BrowserTargetId) => void;
  /** An agent sent the page a command. */
  agentCommand: (targetId: BrowserTargetId) => void;
  /** A tab's page, or undefined for one that is not followed. */
  lifetime: (targetId: BrowserTargetId) => TabLifetime | undefined;
  /** Every page followed, those on their way out included. */
  reading: () => PageReading;
  /** Follows a page whose guest is up; does nothing for one followed already. */
  register: (targetId: BrowserTargetId) => void;
  releaseVisible: (targetId: BrowserTargetId) => void;
  /** Ends every timer: nothing is scheduled or carried out after. */
  stop: () => void;
}

interface Guest {
  /** Being closed; not looked at again. */
  discarding: boolean;
  /** Why it is being closed and what was true of it then, once `discarding`. */
  discard:
    | undefined
    | {
        hiddenForMs: number;
        level: MemoryLevel;
        reason: DiscardReason;
        seen: boolean;
        state: PageState;
      };
  /** When its page last left the screen, or null while drawn. */
  hiddenSince: null | number;
  /** The next look at it, waiting for when its state might change. */
  lookTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the person has seen its page since it was made. */
  seen: boolean;
  unwatch: () => void;
}

/**
 * The lifetime of the window's browser guests, one tab at a time, on
 * Chromium's discard rules, which `nextPageState` (`page-lifetime.ts`) holds
 * whole. This owns the timers, reads each page's facts, and has what the
 * rules return carried out: `asleep` by `sleep`, and `closed` by `discard`,
 * after which the tab stays in the strip with its address and the window
 * opens a fresh guest there when it is shown again.
 *
 * Each page out of sight has a timer of its own for when it could next
 * sleep or its clock runs out, so the seconds are real, and is looked at
 * every few seconds while something no event announces keeps it as it is.
 * Where the system's memory level can be read (`BrowserConfig.memoryLevel`),
 * it is read each minute, and every few seconds while it is not normal: a
 * low or critical level shortens every page's clock, and each critical
 * reading also closes the first page `pagesToClose` names. Each discard, and
 * each discarded page that comes back, is logged with the page counts.
 *
 * Opening and closing tabs is not done here: a guest is made when a tab is
 * opened or shown and destroyed when its tab closes, and this only follows
 * along (`register`, and each guest's destruction).
 */
export function createPageClocks({
  browser,
  discard,
  isDrivenByWorkingAgent,
  lastAgentCommandAt,
  log,
  now = () => performance.now(),
  onDestroyed,
  sleep,
}: PageClocksInput): PageClocks {
  const guests = new Map<BrowserTargetId, Guest>();
  // Set once stopped: nothing is scheduled or carried out after.
  let stopped = false;
  // Kept apart from the guests: a page stays drawn across its guest going
  // and coming back (a crash, a reload), and the guest that returns is
  // still on screen.
  const leases = new Map<BrowserTargetId, number>();
  // Pages discarded this run, by when and why, until each comes back.
  const discarded = new Map<
    BrowserTargetId,
    { at: number; reason: DiscardReason }
  >();
  let memory: MemoryLevel = "normal";

  const isDrawn = (targetId: BrowserTargetId) =>
    (leases.get(targetId) ?? 0) > 0;

  const stateOf = (targetId: BrowserTargetId, guest: Guest): PageState => {
    if (guest.hiddenSince === null) {
      return "drawn";
    }
    return browser.isGuestAsleep(targetId) ? "asleep" : "hidden";
  };

  /** Whether an agent drives the page now; one whose drivers cannot be read counts as driven. */
  const isDriven = (targetId: BrowserTargetId) => {
    try {
      return isDrivenByWorkingAgent(targetId);
    } catch {
      return true;
    }
  };

  const factsOf = (targetId: BrowserTargetId, guest: Guest): PageFacts => {
    const agentAt = lastAgentCommandAt(targetId);
    return {
      agentQuietForMs:
        agentAt === undefined ? Number.POSITIVE_INFINITY : Date.now() - agentAt,
      busy: browser.isGuestBusy(targetId),
      drivenByWorkingAgent: isDriven(targetId),
      edited: browser.isGuestEdited(targetId),
      hiddenForMs: guest.hiddenSince === null ? 0 : now() - guest.hiddenSince,
      popup: browser.isGuestPopup(targetId),
      seen: guest.seen,
    };
  };

  /**
   * Where a page out of sight stands and what is true of it, or undefined
   * while it is drawn, and once it is gone or on its way out.
   */
  const pageOf = (targetId: BrowserTargetId, guest: Guest) =>
    guest.hiddenSince === null ||
    guest.discarding ||
    guests.get(targetId) !== guest
      ? undefined
      : {
          facts: factsOf(targetId, guest),
          guest,
          state: stateOf(targetId, guest),
          targetId,
        };

  const scheduleLook = (
    targetId: BrowserTargetId,
    guest: Guest,
    delay: number,
  ) => {
    clearTimeout(guest.lookTimer);
    if (stopped) {
      return;
    }
    guest.lookTimer = setTimeout(
      () => {
        guest.lookTimer = undefined;
        look(targetId, guest);
      },
      Math.max(0, delay),
    );
  };

  /** How many page tabs main keeps, and how many guests are live and asleep, as `key=value` words. */
  const describeCounts = () => {
    const pageTabs = browser.pageTabCount?.();
    const asleep = [...guests.keys()].filter((targetId) =>
      browser.isGuestAsleep(targetId),
    ).length;
    return sift([
      pageTabs === undefined ? undefined : `pageTabs=${pageTabs}`,
      `guests=${guests.size}`,
      `asleep=${asleep}`,
    ]).join(" ");
  };

  const seconds = (durationMs: number) => `${Math.round(durationMs / 1000)}s`;

  /** Logs a guest discarded once it has gone, and remembers it until it comes back. */
  const noteDiscarded = (targetId: BrowserTargetId, guest: Guest) => {
    const why = guest.discard;
    if (!why) {
      return;
    }
    log.info(
      `page discarded targetId=${targetId} reason=${why.reason} level=${why.level} state=${why.state} seen=${String(why.seen)} hiddenFor=${seconds(why.hiddenForMs)} ${describeCounts()}`,
    );
    discarded.delete(targetId);
    discarded.set(targetId, { at: now(), reason: why.reason });
    const [oldest] = discarded.keys();
    if (discarded.size > DISCARDS_KEPT && oldest !== undefined) {
      discarded.delete(oldest);
    }
  };

  /** Carries out a transition the rules returned for a page out of sight. */
  const enter = (
    targetId: BrowserTargetId,
    guest: Guest,
    from: PageState,
    to: PageState,
  ) => {
    if (to === "closed") {
      clearTimeout(guest.lookTimer);
      guest.discarding = true;
      discard(targetId);
    } else if (to === "asleep" && from === "hidden") {
      sleep(targetId);
    }
  };

  /** Applies a tick to a page out of sight, and sets its next look. */
  const look = (targetId: BrowserTargetId, guest: Guest) => {
    const page = pageOf(targetId, guest);
    if (!page) {
      return;
    }
    const level = memory;
    const to = nextPageState(page.state, {
      facts: page.facts,
      level,
      type: "tick",
    });
    if (to === "closed") {
      const { facts } = page;
      guest.discard = {
        hiddenForMs: facts.hiddenForMs,
        level,
        reason:
          facts.hiddenForMs < clockMs(facts, "normal")
            ? "memory-low"
            : facts.seen
              ? "clock-seen"
              : "clock-unseen",
        seen: facts.seen,
        state: page.state,
      };
    }
    enter(targetId, guest, page.state, to);
    if (to !== "closed") {
      scheduleLook(targetId, guest, nextLookInMs(to, page.facts, level));
    }
  };

  /**
   * Applies an event that needs no facts: the page shown, hidden, or sent a
   * command. Main itself wakes a sleeping page shown or sent a command, and
   * a closed page has no guest here, so only the clock is moved here.
   */
  const apply = (
    targetId: BrowserTargetId,
    guest: Guest,
    event: Extract<PageEvent, { type: "agentCommand" | "hidden" | "shown" }>,
  ) => {
    const from = stateOf(targetId, guest);
    const to = nextPageState(from, event);
    if (to === "drawn") {
      guest.hiddenSince = null;
      guest.seen = true;
      clearTimeout(guest.lookTimer);
      return;
    }
    if (from === "drawn") {
      guest.hiddenSince = now();
      // Main kept a page shown again as its discard was asked for, so it is
      // a page like any other from here.
      guest.discarding = false;
      guest.discard = undefined;
    }
    // Left the screen, or a command restarted its quiet: looked at again
    // once it could sleep.
    scheduleLook(targetId, guest, SLEEP_AFTER_MS);
  };

  let memoryTimer: ReturnType<typeof setTimeout> | undefined;
  let readFailed = false;

  /** Closes the first page the memory level names, if any. */
  const closeForMemory = (level: MemoryLevel) => {
    const pages = [...guests].map(([targetId, guest]) =>
      pageOf(targetId, guest),
    );
    const [first] = pagesToClose(sift(pages), level);
    if (!first) {
      return;
    }
    first.guest.discard = {
      hiddenForMs: first.facts.hiddenForMs,
      level,
      reason: "memory-critical",
      seen: first.facts.seen,
      state: first.state,
    };
    enter(first.targetId, first.guest, first.state, "closed");
  };

  const readMemory = async () => {
    const read = browser.memoryLevel;
    if (!read || stopped) {
      return;
    }
    // A reading that fails keeps the last level: failing to start a process
    // is likeliest when memory is shortest.
    const level = await read().then(
      (reading) => {
        readFailed = false;
        return reading;
      },
      (error: unknown) => {
        if (!readFailed) {
          log.warn(`memory level unread, kept at ${memory}`, error);
        }
        readFailed = true;
        return memory;
      },
    );
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by stop() while memory was read
    if (stopped) {
      return;
    }
    if (level !== memory) {
      log.info(`memory pressure ${memory} -> ${level}`);
      memory = level;
      // Each page's clock is read again at once against the level's.
      for (const [targetId, guest] of guests) {
        if (guest.hiddenSince !== null && !guest.discarding) {
          scheduleLook(targetId, guest, 0);
        }
      }
    }
    if (level !== "normal") {
      closeForMemory(level);
    }
    memoryTimer = setTimeout(
      () => void readMemory(),
      level === "normal" ? DISCARD_CHECK_MS : MEMORY_RECHECK_MS,
    );
  };
  if (browser.memoryLevel) {
    memoryTimer = setTimeout(() => void readMemory(), DISCARD_CHECK_MS);
  }

  return {
    acquireVisible: (targetId) => {
      leases.set(targetId, (leases.get(targetId) ?? 0) + 1);
      const guest = guests.get(targetId);
      if (guest) {
        apply(targetId, guest, { type: "shown" });
      }
    },
    // A command restarts the tab's quiet; the timer looks again once it has
    // been quiet long enough.
    agentCommand: (targetId) => {
      const guest = guests.get(targetId);
      if (guest && guest.hiddenSince !== null) {
        apply(targetId, guest, { type: "agentCommand" });
      }
    },
    lifetime: (targetId) => {
      const guest = guests.get(targetId);
      if (!guest) {
        return undefined;
      }
      if (guest.hiddenSince === null) {
        return { drawn: true, hiddenForMs: null, unloadsInMs: null };
      }
      const hiddenForMs = now() - guest.hiddenSince;
      const clock = clockMs(guest, memory);
      const agentAt = lastAgentCommandAt(targetId);
      const protectedFor =
        agentAt === undefined
          ? 0
          : AGENT_PROTECTION_MS - (Date.now() - agentAt);
      return {
        drawn: false,
        hiddenForMs,
        unloadsInMs:
          browser.isGuestEdited(targetId) || browser.isGuestPopup(targetId)
            ? null
            : Math.max(0, clock - hiddenForMs, protectedFor),
      };
    },
    reading: () => ({
      level: memory,
      pages: [...guests].map(([targetId, guest]) => ({
        facts: factsOf(targetId, guest),
        state: stateOf(targetId, guest),
        targetId,
      })),
    }),
    register: (targetId) => {
      if (stopped || guests.has(targetId)) {
        return;
      }
      const drawn = isDrawn(targetId);
      const wasDiscarded = discarded.get(targetId);
      if (wasDiscarded) {
        discarded.delete(targetId);
        log.info(
          `page restored targetId=${targetId} reason=${wasDiscarded.reason} discardedFor=${seconds(now() - wasDiscarded.at)} shown=${String(drawn)} ${describeCounts()}`,
        );
      }
      const guest: Guest = {
        discard: undefined,
        discarding: false,
        hiddenSince: drawn ? null : now(),
        lookTimer: undefined,
        seen: drawn,
        unwatch: noop,
      };
      guests.set(targetId, guest);
      // Called at once for a guest already gone, which leaves nothing behind.
      guest.unwatch = onDestroyed(targetId, () => {
        clearTimeout(guest.lookTimer);
        if (guests.get(targetId) === guest) {
          guests.delete(targetId);
        }
        noteDiscarded(targetId, guest);
      });
      if (guests.get(targetId) === guest && guest.hiddenSince !== null) {
        scheduleLook(targetId, guest, 0);
      }
    },
    releaseVisible: (targetId) => {
      const count = (leases.get(targetId) ?? 0) - 1;
      if (count > 0) {
        leases.set(targetId, count);
        return;
      }
      leases.delete(targetId);
      const guest = guests.get(targetId);
      if (guest) {
        apply(targetId, guest, { type: "hidden" });
      }
    },
    stop: () => {
      stopped = true;
      clearTimeout(memoryTimer);
      for (const guest of guests.values()) {
        clearTimeout(guest.lookTimer);
        guest.unwatch();
      }
      guests.clear();
    },
  };
}
