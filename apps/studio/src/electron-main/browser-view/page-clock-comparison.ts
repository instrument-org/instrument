import {
  DISCARD_CHECK_MS,
  type MemoryLevel,
  nextPageState,
  type PageFacts,
  type PageReading,
  pagesToClose,
  SLEEP_RECHECK_MS,
} from "@instrument-org/workspace/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import ms from "ms";
import { AsyncLocalStorage } from "node:async_hooks";
import { pick } from "radashi";

/** What becomes of a page: it is put to sleep, or closed with its tab kept. */
type Act = "close" | "sleep";

/** What two accounts of a page can differ in. */
type Difference =
  /** Whether an agent keeps it awake, keeps it, or neither (`agentHold`). */
  | "agent"
  | "asleep"
  | "busy"
  | "edited"
  /** One of the two does not follow it. */
  | "followed"
  | "hidden-for"
  /** Both read the same of it, and the host has not done what the rules say. */
  | "late"
  /** The memory level, of no one page. */
  | "level"
  /** Critical memory closed another page than the one hidden longest. */
  | "order"
  | "seen"
  | "shown";

type Page = PageReading["pages"][number];

/**
 * How far apart the two may hear of or do the same thing: a window tells
 * each of them over a port of its own, and each has timers of its own.
 */
export const MARGIN_MS = ms("1 second");

/**
 * How long the host's copy of what main reads of a page may lag it: what
 * raises no event is read again every `GUESTS_READ_AGAIN_MS` (5 s).
 */
const COPY_MARGIN_MS = ms("5 seconds") + MARGIN_MS;

/** How long the two may go on reading different memory levels: each reads it once a minute, on its own minute. */
const LEVEL_MARGIN_MS = DISCARD_CHECK_MS + MARGIN_MS;

/** How long the host may take over an act both agree on: until its own next look at the page. */
const LATE_AFTER_MS: Record<Act, number> = {
  close: DISCARD_CHECK_MS + MARGIN_MS,
  sleep: SLEEP_RECHECK_MS + MARGIN_MS,
};

/** How often every page's accounts are compared while nothing happens. */
export const READING_EVERY_MS = ms("1 minute");

/** How long after a run starts the windows have said again which pages they draw. */
export const RUN_SETTLES_MS = ms("10 seconds");

/** How often what was counted is logged, while anything was. */
const TOTALS_EVERY_MS = ms("15 minutes");

/** How many differences are logged in one launch; the rest are only counted. */
export const DIFFERENCES_LOGGED = 40;

/** How many stretches of a run in which the host heard late are kept. */
const STRETCHES_KEPT = 20;

/** The facts of a page nothing keeps. */
const NOTHING_KEEPS = {
  agentQuietForMs: Number.POSITIVE_INFINITY,
  busy: false,
  drivenByWorkingAgent: false,
  edited: false,
  hiddenForMs: Number.POSITIVE_INFINITY,
} satisfies Partial<PageFacts>;

/** What can keep a page, and the facts that say so. */
const HOLDS = [
  ["agent", ["agentQuietForMs", "drivenByWorkingAgent"]],
  ["busy", ["busy"]],
  ["edited", ["edited"]],
  ["hidden-for", ["hiddenForMs"]],
] as const satisfies readonly [Difference, readonly (keyof PageFacts)[]][];

function noCounts() {
  return {
    /** Readings the host answered, and those asked of it. */
    answered: 0,
    asked: 0,
    closes: 0,
    differs: 0,
    /** Readings the host took longer than the margin to answer, so held. */
    held: 0,
    /** The longest the two were apart in the same act, in ms. */
    longestMs: 0,
    pages: 0,
    sleeps: 0,
    timing: 0,
    /** Acts apart only for what the host could not have heard. */
    unheard: 0,
  };
}

/** Whether the rules put a page not drawn to sleep, or close it, on these facts. */
function isDue(act: Act, facts: PageFacts, level: MemoryLevel): boolean {
  const ticked = nextPageState("hidden", { facts, level, type: "tick" });
  return act === "sleep"
    ? ticked !== "hidden"
    : ticked === "closed" ||
        nextPageState("hidden", { facts, level, type: "memory" }) === "closed";
}

/** The facts as they will read a margin from now. */
function aMarginOn(facts: PageFacts): PageFacts {
  return {
    ...facts,
    agentQuietForMs: facts.agentQuietForMs + MARGIN_MS,
    hiddenForMs: facts.hiddenForMs + MARGIN_MS,
  };
}

/** What of `page` keeps the act from it, or nothing when it is due within the margin. */
function heldBy(act: Act, page: Page, level: MemoryLevel): Difference[] {
  if (page.state === "drawn") {
    return ["shown"];
  }
  const facts = aMarginOn(page.facts);
  if (isDue(act, facts, level)) {
    return [];
  }
  return HOLDS.flatMap(([hold, saidBy]) =>
    isDue(act, { ...facts, ...NOTHING_KEEPS, ...pick(facts, saidBy) }, level)
      ? []
      : [hold],
  );
}

/** How an agent holds a page: awake, only from being closed, or not at all. */
function agentHold(facts: PageFacts): "awake" | "kept" | "none" {
  const alone = {
    ...facts,
    ...NOTHING_KEEPS,
    agentQuietForMs: facts.agentQuietForMs,
    drivenByWorkingAgent: facts.drivenByWorkingAgent,
  };
  if (!isDue("sleep", alone, "normal")) {
    return "awake";
  }
  return isDue("close", alone, "normal") ? "none" : "kept";
}

function seconds(durationMs: number): string {
  return Number.isFinite(durationMs)
    ? `${(durationMs / 1000).toFixed(1)}s`
    : "never";
}

/** A page as one of the two has it, in the line of a difference: what is true of it and never what it is. */
function describe(page: Page | undefined): string {
  if (!page) {
    return "[none]";
  }
  const { facts, state } = page;
  return `[state=${state} hiddenFor=${seconds(facts.hiddenForMs)} seen=${String(facts.seen)} quiet=${seconds(facts.agentQuietForMs)} driven=${String(facts.drivenByWorkingAgent)} busy=${String(facts.busy)} edited=${String(facts.edited)}]`;
}

/**
 * Compares the host's clocks, whose acts are the ones carried out, with
 * main's (`page-clocks.ts`), which only decide: each act of either against
 * the other's, and every page's facts once a minute. What the two agree on
 * is counted, and logged as totals; what they differ in is logged once per
 * page and fact until they agree again.
 *
 * A difference counts once it has lasted longer than the two can hear of
 * the same thing apart (`MARGIN_MS`; `COPY_MARGIN_MS` for what the host reads
 * of main's copy; `LEVEL_MARGIN_MS` for the memory level). The exception is a
 * page the host closes while main reads something that keeps it: the page is
 * gone, so there is nothing to wait for.
 *
 * What the host could not have heard is not a difference: a run knows of no
 * page from before it started, and one held up hears of what happened
 * meanwhile once it goes on.
 */
export function createPageClockComparison({
  ask,
  failed,
  log,
  now = () => performance.now(),
  read,
}: {
  /** Where the host has every page; rejects while none runs, and may never answer from one held up. */
  ask: () => Promise<PageReading | undefined>;
  /** Told of the comparison's own first failure, which goes no further. */
  failed: (error: unknown) => void;
  log: (line: string) => void;
  now?: () => number;
  /** Where main has every page. */
  read: () => PageReading;
}) {
  // An act arrives inside the host's call for it, and main may not ask the
  // host anything as part of answering one (`refuseHostLoop`).
  const outsideTheCall = AsyncLocalStorage.snapshot();
  let counts = noCounts();
  let totalsAt = now();
  let logged = 0;
  let hasFailed = false;
  /** The host's run, or undefined between runs. */
  let run:
    | undefined
    | {
        /** When a reading was last answered at once. */
        answeredAt: number;
        /** The pages it closed, each with when, until it is gone. */
        closed: Map<BrowserTargetId, number>;
        /** Stretches in which it did not hear of what happened, each heard of by its end. */
        deaf: { from: number; until: number }[];
        level: MemoryLevel;
        startedAt: number;
      };
  /** Acts one of the two has done and the other has not, by page. */
  const waiting = new Map<
    BrowserTargetId,
    { act: Act; at: number; by: "host" | "main"; level: MemoryLevel }
  >();
  /** The last act both did of each page, and the stretch out of sight it was for. */
  const agreed = new Map<
    BrowserTargetId,
    { act: Act; hiddenSince: number; workedAt: number }
  >();
  /** What the two differ in now, by page, with when that was first read and whether it is logged. */
  const differing = new Map<
    "level" | BrowserTargetId,
    Map<Difference, { since: number; told: boolean }>
  >();
  let timer: { at: number; id: ReturnType<typeof setTimeout> } | undefined;
  let isAsking = false;
  let askedAt = Number.NEGATIVE_INFINITY;

  const comparesFrom = () =>
    run === undefined
      ? Number.POSITIVE_INFINITY
      : run.startedAt + RUN_SETTLES_MS;

  /** The stretch, if any, in which the host did not hear the page leave the screen. */
  const deafWhenHidden = (page: Page, at: number) => {
    const hiddenSince = at - page.facts.hiddenForMs;
    return run?.deaf.find(
      ({ from, until }) => hiddenSince >= from && hiddenSince <= until,
    );
  };

  /** Whether the host closed the page a moment ago, its guest on its way out. */
  const isLeaving = (targetId: BrowserTargetId, at: number) => {
    const closedAt = run?.closed.get(targetId);
    if (closedAt !== undefined && at - closedAt >= COPY_MARGIN_MS) {
      run?.closed.delete(targetId);
      return false;
    }
    return closedAt !== undefined;
  };

  /** Main's facts of a page as the host could know them: hidden when the host heard so, and seen only by the run that saw it. */
  const asHeard = (main: Page, host: Page, at: number): PageFacts => {
    const deaf = deafWhenHidden(main, at);
    const heardAt = at - host.facts.hiddenForMs;
    return deaf &&
      main.facts.hiddenForMs > host.facts.hiddenForMs &&
      heardAt <= deaf.until + MARGIN_MS
      ? {
          ...main.facts,
          hiddenForMs: host.facts.hiddenForMs,
          seen:
            deaf.from === Number.NEGATIVE_INFINITY
              ? main.facts.seen && host.facts.seen
              : main.facts.seen,
        }
      : main.facts;
  };

  const differencesOf = (
    host: Page | undefined,
    main: Page | undefined,
    at: number,
  ): Difference[] => {
    if (!host || !main) {
      return ["followed"];
    }
    if (host.state === "drawn" || main.state === "drawn") {
      return host.state === main.state ? [] : ["shown"];
    }
    const heard = asHeard(main, host, at);
    const found: Difference[] = [];
    if (host.state !== main.state) {
      found.push("asleep");
    }
    if (host.facts.busy !== heard.busy) {
      found.push("busy");
    }
    if (host.facts.edited !== heard.edited) {
      found.push("edited");
    }
    // Of an act only one of the two has done, a command only one of them
    // heard is why, though the page is held alike by now.
    if (
      agentHold(host.facts) !== agentHold(heard) ||
      (waiting.has(main.targetId) &&
        Math.abs(host.facts.agentQuietForMs - heard.agentQuietForMs) >
          MARGIN_MS)
    ) {
      found.push("agent");
    }
    if (host.facts.seen !== heard.seen) {
      found.push("seen");
    }
    if (Math.abs(host.facts.hiddenForMs - heard.hiddenForMs) > MARGIN_MS) {
      found.push("hidden-for");
    }
    return found;
  };

  const marginOf = (difference: Difference) => {
    switch (difference) {
      case "asleep":
      case "busy":
      case "edited": {
        return COPY_MARGIN_MS;
      }
      case "level": {
        return LEVEL_MARGIN_MS;
      }
      default: {
        return MARGIN_MS;
      }
    }
  };

  const differ = (
    target: string,
    on: readonly Difference[],
    during: "reading" | Act,
    accounts: { host?: Page | undefined; main?: Page | undefined },
    level: { host: MemoryLevel; main: MemoryLevel },
  ) => {
    counts.differs += 1;
    logged += 1;
    if (logged <= DIFFERENCES_LOGGED) {
      log(
        `page clocks differ targetId=${target} on=${on.join(",")} during=${during} host=${describe(accounts.host)} main=${describe(accounts.main)} level=${level.host}/${level.main}`,
      );
    }
    if (logged === DIFFERENCES_LOGGED) {
      log("page clocks differ, and the rest of this launch is only counted");
    }
  };

  const pageOf = (targetId: BrowserTargetId, { pages }: PageReading) =>
    pages.find((page) => page.targetId === targetId);

  /** Both have put the page to sleep or closed it, `apartMs` apart. */
  const agree = (act: Act, page: Page | undefined, apartMs: number) => {
    counts[act === "sleep" ? "sleeps" : "closes"] += 1;
    counts.longestMs = Math.max(counts.longestMs, apartMs);
    if (apartMs > MARGIN_MS) {
      counts.timing += 1;
    }
    if (page) {
      agreed.set(page.targetId, { act, ...stretchOf(page) });
    }
  };

  /** Which stretch out of sight a page is in: when it left the screen, and an agent's last work in it. */
  const stretchOf = ({ facts }: Page) => ({
    hiddenSince: now() - facts.hiddenForMs,
    workedAt: now() - facts.agentQuietForMs,
  });

  /**
   * Whether both did this already for the stretch the page is in: a sleep
   * main refuses, as for a page in full screen, is asked for again at every
   * look.
   */
  const isAgreed = (act: Act, page: Page) => {
    const last = agreed.get(page.targetId);
    const stretch = stretchOf(page);
    const isSame = (a: number, b: number) =>
      a === b || Math.abs(a - b) < MARGIN_MS;
    return (
      last?.act === act &&
      isSame(last.hiddenSince, stretch.hiddenSince) &&
      isSame(last.workedAt, stretch.workedAt)
    );
  };

  const checkWithin = (delayMs: number) => {
    const at = now() + delayMs;
    if (timer !== undefined && timer.at <= at) {
      return;
    }
    clearTimeout(timer?.id);
    const id = outsideTheCall(() =>
      setTimeout(
        () => {
          timer = undefined;
          void check().catch(noteFailure);
        },
        Math.max(0, delayMs),
      ),
    );
    timer = { at, id };
  };

  /** The page main would have closed for critical memory before the one the host did, if any. */
  const closedBefore = (
    act: Act,
    page: Page,
    main: PageReading,
    level: MemoryLevel,
  ) => {
    const facts = aMarginOn(page.facts);
    if (
      act === "sleep" ||
      nextPageState("hidden", { facts, level, type: "tick" }) === "closed"
    ) {
      return undefined;
    }
    const at = now();
    const [first] = pagesToClose(
      main.pages.filter(({ targetId }) => !isLeaving(targetId, at)),
      level,
    );
    return first &&
      first.facts.hiddenForMs - page.facts.hiddenForMs > MARGIN_MS &&
      !deafWhenHidden(first, at) &&
      !deafWhenHidden(page, at)
      ? first
      : undefined;
  };

  /** The host is about to put a page to sleep or close it. */
  const hostActs = (act: Act, targetId: BrowserTargetId) => {
    if (!run) {
      return;
    }
    const at = now();
    const main = read();
    const page = pageOf(targetId, main);
    const { level } = run;
    const levels = { host: level, main: main.level };
    const before = waiting.get(targetId);
    if (before?.by === "main" && before.act === act) {
      waiting.delete(targetId);
      agree(act, page, at - before.at);
    } else if (page && !isAgreed(act, page)) {
      const holds = heldBy(act, page, level);
      if (holds.length === 0) {
        agree(act, page, 0);
        const first = closedBefore(act, page, main, level);
        if (first) {
          differ(targetId, ["order"], act, { host: page, main: first }, levels);
        }
      } else if (
        deafWhenHidden(page, at)?.from === Number.NEGATIVE_INFINITY &&
        heldBy(act, { ...page, facts: { ...page.facts, seen: false } }, level)
          .length === 0
      ) {
        counts.unheard += 1;
      } else if (act === "close" && !holds.includes("shown")) {
        differ(targetId, holds, act, { main: page }, levels);
      } else {
        // Refused by main where the page is shown, so there to look at
        // again, as one put to sleep is.
        waiting.set(targetId, { act, at, by: "host", level });
        checkWithin(MARGIN_MS);
      }
    }
    if (act === "close") {
      run.closed.set(targetId, at);
    }
  };

  /** Main's clocks would put a page to sleep or close it. */
  const mainActs = (act: Act, targetId: BrowserTargetId) => {
    const at = now();
    if (at < comparesFrom()) {
      return;
    }
    const main = read();
    const page = pageOf(targetId, main);
    const before = waiting.get(targetId);
    if (before?.act === act) {
      if (before.by === "host") {
        waiting.delete(targetId);
        agree(act, page, at - before.at);
      }
      return;
    }
    if (page && !isAgreed(act, page)) {
      waiting.set(targetId, { act, at, by: "main", level: main.level });
      checkWithin(MARGIN_MS);
    }
  };

  /** Settles what the reading says of an act only one of the two has done. */
  const settleWaiting = (host: PageReading, main: PageReading, at: number) => {
    for (const [targetId, { act, at: since, by, level }] of waiting) {
      const theirs = pageOf(targetId, host);
      const ours = pageOf(targetId, main);
      if (!theirs || !ours) {
        // Its guest went: its tab was closed, or its page crashed.
        waiting.delete(targetId);
        continue;
      }
      const facts = differing.get(targetId);
      if (facts?.size) {
        // The fact is what differs, and is told once it has for its margin.
        if ([...facts.values()].some(({ told }) => told)) {
          waiting.delete(targetId);
        }
        continue;
      }
      if (
        by === "host" ||
        ours.state === "drawn" ||
        !isDue(act, ours.facts, level) ||
        (act === "sleep" && ours.state === "asleep")
      ) {
        // The two read the page alike, and it was shown, worked in or done
        // meanwhile.
        waiting.delete(targetId);
        counts.timing += 1;
        continue;
      }
      if (!isDue(act, asHeard(ours, theirs, at), level)) {
        waiting.delete(targetId);
        counts.unheard += 1;
        continue;
      }
      if (at - since <= LATE_AFTER_MS[act]) {
        checkWithin(LATE_AFTER_MS[act] + MARGIN_MS - (at - since));
        continue;
      }
      waiting.delete(targetId);
      if (isDue(act, theirs.facts, host.level)) {
        differ(
          targetId,
          ["late"],
          act,
          { host: theirs, main: ours },
          { host: host.level, main: main.level },
        );
      } else {
        // The memory level passed between the two's readings of it.
        counts.timing += 1;
      }
    }
  };

  /** Keeps what the two differ in of a page, telling what has lasted past its margin. */
  const noteDifferences = (
    key: "level" | BrowserTargetId,
    found: readonly Difference[],
    accounts: { host?: Page | undefined; main?: Page | undefined },
    level: { host: MemoryLevel; main: MemoryLevel },
    at: number,
  ) => {
    const known =
      differing.get(key) ??
      new Map<Difference, { since: number; told: boolean }>();
    for (const [difference, { told }] of known) {
      if (!found.includes(difference)) {
        known.delete(difference);
        counts.timing += told ? 0 : 1;
      }
    }
    for (const difference of found) {
      if (!known.has(difference)) {
        known.set(difference, { since: at, told: false });
      }
    }
    const lasting = [...known].filter(
      ([difference, { since, told }]) =>
        !told && at - since >= marginOf(difference),
    );
    if (lasting.length > 0) {
      const act = key === "level" ? undefined : waiting.get(key)?.act;
      differ(
        key === "level" ? "none" : key,
        lasting.map(([difference]) => difference),
        act ?? "reading",
        accounts,
        level,
      );
      for (const [difference, { since }] of lasting) {
        known.set(difference, { since, told: true });
      }
    }
    for (const [difference, { since, told }] of known) {
      if (!told) {
        checkWithin(since + marginOf(difference) - at);
      }
    }
    if (known.size === 0) {
      differing.delete(key);
    } else {
      differing.set(key, known);
    }
  };

  const compare = (host: PageReading, main: PageReading, at: number) => {
    const level = { host: host.level, main: main.level };
    const targetIds = new Set(
      [...host.pages, ...main.pages].map(({ targetId }) => targetId),
    );
    for (const targetId of targetIds) {
      const accounts = {
        host: pageOf(targetId, host),
        main: pageOf(targetId, main),
      };
      // One the host closed is on its way out, and each hears of its end in
      // its own time.
      const found = isLeaving(targetId, at)
        ? []
        : differencesOf(accounts.host, accounts.main, at);
      counts.pages += found.length === 0 ? 1 : 0;
      noteDifferences(targetId, found, accounts, level, at);
    }
    noteDifferences(
      "level",
      host.level === main.level ? [] : ["level"],
      {},
      level,
      at,
    );
    settleWaiting(host, main, at);
    for (const targetId of agreed.keys()) {
      if (!targetIds.has(targetId)) {
        agreed.delete(targetId);
      }
    }
    for (const key of differing.keys()) {
      if (key !== "level" && !targetIds.has(key)) {
        differing.delete(key);
      }
    }
  };

  const check = async () => {
    checkWithin(READING_EVERY_MS);
    if (now() - totalsAt >= TOTALS_EVERY_MS) {
      logTotals();
    }
    const asked = run;
    const start = now();
    if (!asked || isAsking || start < comparesFrom()) {
      return;
    }
    const isOpen =
      waiting.size > 0 ||
      [...differing.values()].some((facts) =>
        [...facts.values()].some(({ told }) => !told),
      );
    const readingIn = askedAt + READING_EVERY_MS - start;
    if (!isOpen && (readingIn > 0 || read().pages.length === 0)) {
      checkWithin(readingIn > 0 ? readingIn : READING_EVERY_MS);
      return;
    }
    isAsking = true;
    askedAt = start;
    counts.asked += 1;
    let host: PageReading | undefined;
    try {
      host = await ask();
    } catch {
      // Its run ended, which `hostEnded` tells of.
    }
    if (run !== asked) {
      return;
    }
    isAsking = false;
    if (!host) {
      return;
    }
    const at = now();
    counts.answered += 1;
    asked.level = host.level;
    if (at - start > MARGIN_MS) {
      // Held up since some moment after its last answer. What each differs
      // in is read afresh, now that it goes on.
      counts.held += 1;
      asked.deaf.push({ from: asked.answeredAt, until: at });
      asked.deaf.splice(0, asked.deaf.length - STRETCHES_KEPT);
      for (const facts of differing.values()) {
        for (const fact of facts.values()) {
          fact.since = at;
        }
      }
      for (const act of waiting.values()) {
        act.at = at;
      }
      checkWithin(MARGIN_MS);
    } else {
      compare(host, read(), at);
    }
    asked.answeredAt = at;
  };

  const logTotals = () => {
    totalsAt = now();
    const { answered, asked, closes, differs, held, longestMs } = counts;
    const { pages, sleeps, timing, unheard } = counts;
    if (sleeps + closes + asked + differs + timing + unheard === 0) {
      return;
    }
    log(
      `page clocks compared sleeps=${sleeps} closes=${closes} pages=${pages} timing=${timing} longest=${Math.round(longestMs)}ms unheard=${unheard} held=${held} differs=${differs} readings=${answered}/${asked}`,
    );
    counts = noCounts();
  };

  const noteFailure = (error: unknown) => {
    if (!hasFailed) {
      hasFailed = true;
      failed(error);
    }
  };

  /** `act` for code that has its own work to do: what fails here goes to `failed`. */
  const guarded =
    <Args extends unknown[]>(act: (...args: Args) => void) =>
    (...args: Args) => {
      try {
        act(...args);
      } catch (error) {
        noteFailure(error);
      }
    };

  checkWithin(READING_EVERY_MS);

  return {
    hostActs: guarded(hostActs),
    /** The run ended, and what it knew of the pages with it. */
    hostEnded: guarded(() => {
      run = undefined;
      isAsking = false;
      waiting.clear();
      differing.clear();
    }),
    /** The host was told the memory level. */
    hostReadLevel: guarded((level: MemoryLevel) => {
      if (run) {
        run.level = level;
      }
    }),
    hostStarted: guarded(() => {
      const at = now();
      run = {
        answeredAt: at,
        closed: new Map(),
        deaf: [{ from: Number.NEGATIVE_INFINITY, until: at + RUN_SETTLES_MS }],
        level: "normal",
        startedAt: at,
      };
      checkWithin(RUN_SETTLES_MS);
    }),
    /** Logs what was counted since the last totals, where anything was. */
    logTotals: guarded(logTotals),
    mainActs: guarded(mainActs),
    stop: () => {
      clearTimeout(timer?.id);
      run = undefined;
    },
  };
}
