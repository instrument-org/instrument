import ms from "ms";
import { noop } from "radashi";

import { type AppWait } from "../../schemas/app-wait";
import { type StoreId } from "../../schemas/store-id";

/**
 * How fast the agent's calls reach each connected app, counted over every
 * chat and task on this computer: a service limits the account, so calls that
 * each keep their own pace still go over it together.
 *
 * At most `CALLS_AT_ONCE` calls to an app run together and the rest wait in
 * line. When the service refuses a request as too many (HTTP 429), every call
 * to that app holds for as long as it asked, then one request goes first and
 * the others follow once it is taken. A refused request was not carried out,
 * so sending it again repeats nothing.
 *
 * A call never waits without an end: past `HOLD_LIMIT_MS` it fails with the
 * reason, and past `LINE_LIMIT_MS` in line it goes anyway, since that limit is
 * this app's and not the service's. A call made with `waits: false` skips all
 * of it and gets the service's own answer.
 */

const CALLS_AT_ONCE = 8;
const LINE_LIMIT_MS = ms("30 seconds");
const HOLD_LIMIT_MS = ms("45 seconds");

/** The pause after a refusal that names none, doubled for each one in a row. */
const UNNAMED_PAUSE_MS = ms("10 seconds");

/** The longest pause kept, so a service that asks for hours is still tried again. */
const MAX_PAUSE_MS = ms("1 minute");

/** How long the others wait on the first request after a pause. A refusal comes back well within it. */
const FIRST_REQUEST_MS = ms("5 seconds");

/** Waits shorter than this are not told to the agent. */
const TOLD_WAIT_MS = ms("3 seconds");

/** Waits remembered, oldest dropped first. */
const MAX_WAITS = 200;

/** Who a call is for and whether it keeps the app's pace. */
export interface AppCall {
  sessionId: StoreId.Session;
  signal?: AbortSignal;
  slug: string;
  waits: boolean;
}

/** A call's way to send its requests at the app's pace. */
export interface PacedCall extends AppCall {
  /**
   * Sends one request, waiting out a pause the app asked for and sending
   * again after a refusal while the call has time left to wait. Resolves to
   * the last refusal when it does not. `signal` ends the wait.
   */
  send: (
    request: () => Promise<Response>,
    signal?: AbortSignal | null,
  ) => Promise<Response>;
}

/** A call that was not sent, since the app asked for a longer pause than a call waits. */
export class AppPausedError extends Error {
  constructor(slug: string, leftMs: number) {
    const left = ms(Math.max(1, Math.ceil(leftMs / 1000)) * 1000, {
      long: true,
    });
    super(
      `${slug} is refusing requests because too many were sent (HTTP 429). This call was not sent, so nothing was done. Try again in ${left}.`,
    );
  }
}

interface OneTime {
  done: Promise<void>;
  finish: () => void;
}

interface Pause {
  /** Set while one request finds out whether the pause is over. */
  first?: OneTime;
  /** When the service said to come back, which may be past `until`. */
  asked: number;
  /** How many refusals in a row, each after waiting the one before it out. */
  refusals: number;
  until: number;
}

interface Pace {
  line: (() => void)[];
  pause?: Pause;
  running: number;
}

const paces = new Map<string, Pace>();
const waits: (AppWait & { at: number; sessionId: StoreId.Session })[] = [];

function paceOf(slug: string): Pace {
  let pace = paces.get(slug);
  if (!pace) {
    pace = { line: [], running: 0 };
    paces.set(slug, pace);
  }
  return pace;
}

/** Forgets every app's pace and every wait, for tests. */
export function resetAppPace(): void {
  paces.clear();
  waits.length = 0;
}

/** Runs one call to an app at the pace its calls share. */
export async function atAppPace<T>(
  call: AppCall,
  run: (paced: PacedCall) => Promise<T>,
): Promise<T> {
  const pace = paceOf(call.slug);
  if (!call.waits) {
    return run({
      ...call,
      send: async (request) => (await sendOnce(pace, request)).response,
    });
  }
  const cameAt = Date.now();
  await standInLine(pace, call.signal);
  const inLineMs = Date.now() - cameAt;
  let heldMs = 0;
  try {
    return await run({
      ...call,
      send: async (request, requestSignal) => {
        const signals = [call.signal, requestSignal].filter(
          (each) => each !== undefined && each !== null,
        );
        const signal = AbortSignal.any(signals);
        for (;;) {
          const from = Date.now();
          try {
            await pauseOver(pace, call.slug, HOLD_LIMIT_MS - heldMs, signal);
          } finally {
            heldMs += Date.now() - from;
          }
          const { pause, response } = await sendOnce(pace, request);
          if (!pause || pause.until - Date.now() > HOLD_LIMIT_MS - heldMs) {
            return response;
          }
        }
      },
    });
  } finally {
    leaveLine(pace);
    noteWait(call, "paused", heldMs);
    noteWait(call, "in-line", inLineMs);
  }
}

/** The waits a session's calls had since `from`, one for each app and reason. */
export function appWaitsSince(
  sessionId: StoreId.Session,
  from: number,
): AppWait[] {
  const found: AppWait[] = [];
  for (const wait of waits) {
    if (wait.sessionId !== sessionId || wait.at < from) {
      continue;
    }
    const same = found.find(
      (each) => each.app === wait.app && each.why === wait.why,
    );
    if (same) {
      same.calls += wait.calls;
      same.longestMs = Math.max(same.longestMs, wait.longestMs);
    } else {
      const { app, calls, longestMs, why } = wait;
      found.push({ app, calls, longestMs, why });
    }
  }
  return found;
}

function noteWait(
  { sessionId, slug }: AppCall,
  why: AppWait["why"],
  longestMs: number,
): void {
  if (longestMs < TOLD_WAIT_MS) {
    return;
  }
  waits.push({
    app: slug,
    at: Date.now(),
    calls: 1,
    longestMs,
    sessionId,
    why,
  });
  if (waits.length > MAX_WAITS) {
    waits.shift();
  }
}

async function standInLine(pace: Pace, signal?: AbortSignal): Promise<void> {
  if (pace.running < CALLS_AT_ONCE) {
    pace.running++;
    return;
  }
  const { done, finish: goes } = oneTime();
  pace.line.push(goes);
  try {
    await waited(done, LINE_LIMIT_MS, signal);
  } catch (error) {
    // Called off at the moment its place came up: the place goes to the next.
    if (!stepOut(pace, goes)) {
      leaveLine(pace);
    }
    throw error;
  }
  // Still in line after the longest wait, so it goes beside the others.
  if (stepOut(pace, goes)) {
    pace.running++;
  }
}

/** Takes a call out of the line, or answers false where its place already came up. */
function stepOut(pace: Pace, goes: () => void): boolean {
  const at = pace.line.indexOf(goes);
  if (at === -1) {
    return false;
  }
  pace.line.splice(at, 1);
  return true;
}

/** Gives a finished call's place to the next in line. */
function leaveLine(pace: Pace): void {
  const next = pace.running <= CALLS_AT_ONCE ? pace.line.shift() : undefined;
  if (next) {
    next();
  } else {
    pace.running--;
  }
}

/**
 * Waits until the app takes requests again. The first caller after a pause
 * goes ahead alone, and the rest wait for what it finds out.
 */
async function pauseOver(
  pace: Pace,
  slug: string,
  timeLeft: number,
  signal: AbortSignal,
): Promise<void> {
  const giveUpAt = Date.now() + timeLeft;
  for (;;) {
    const { pause } = pace;
    if (!pause) {
      return;
    }
    const now = Date.now();
    if (pause.until > now) {
      if (pause.until > giveUpAt) {
        throw new AppPausedError(slug, pause.asked - now);
      }
      await waited(undefined, pause.until - now, signal);
    } else if (pause.first) {
      await waited(pause.first.done, FIRST_REQUEST_MS, signal);
      // No refusal in that long means the request was taken and is slow.
      if (pace.pause === pause && pause.until <= Date.now()) {
        endPause(pace, pause);
      }
    } else {
      pause.first = oneTime();
      return;
    }
  }
}

function endPause(pace: Pace, pause: Pause): void {
  if (pace.pause === pause) {
    pace.pause = undefined;
  }
  pause.first?.finish();
}

/** Sends a request now, and starts or ends the app's pause by its answer. */
async function sendOnce(
  pace: Pace,
  request: () => Promise<Response>,
): Promise<{ pause?: Pause; response: Response }> {
  const sentAt = Date.now();
  const before = pace.pause;
  let response: Response;
  try {
    response = await request();
  } catch (error) {
    // A request that failed some other way says nothing of the pause, so the
    // others are let go to find out for themselves.
    if (before && before.until <= sentAt) {
      endPause(pace, before);
    }
    throw error;
  }
  if (response.status !== 429) {
    // One sent before the refusal can still be answered after it.
    if (before) {
      endPause(pace, before);
    }
    return { response };
  }
  const body = await response.text().catch(() => "");
  const now = Date.now();
  const named = namedPause(response.headers, body, now);
  // One that ended long ago says nothing of this refusal.
  const last =
    pace.pause && pace.pause.until + MAX_PAUSE_MS >= sentAt
      ? pace.pause
      : undefined;
  // Requests out together are refused together, which is one refusal.
  const again = last !== undefined && last.until <= sentAt;
  const refusals = last === undefined ? 1 : last.refusals + (again ? 1 : 0);
  const floor = refusals === 1 ? 0 : UNNAMED_PAUSE_MS * 2 ** (refusals - 1);
  const pauseMs = Math.max(named ?? UNNAMED_PAUSE_MS, floor);
  const pause: Pause = {
    asked: Math.max(now + pauseMs, last?.asked ?? 0),
    refusals,
    until: Math.max(now + Math.min(pauseMs, MAX_PAUSE_MS), last?.until ?? 0),
  };
  pace.pause?.first?.finish();
  pace.pause = pause;
  return { pause, response: new Response(body, response) };
}

/**
 * How long a refusal asks for: its `Retry-After` header, in seconds or as a
 * date, or the `retry_after` seconds some services put in the body.
 */
function namedPause(
  headers: Headers,
  body: string,
  now: number,
): number | undefined {
  const header = headers.get("retry-after")?.trim();
  if (header) {
    const until = /^\d+(\.\d+)?$/.test(header)
      ? now + Number(header) * 1000
      : Date.parse(header);
    if (!Number.isNaN(until)) {
      return Math.max(0, until - now);
    }
  }
  const seconds = /"retry_after"\s*:\s*"?(\d+(?:\.\d+)?)/.exec(body)?.[1];
  return seconds === undefined ? undefined : Number(seconds) * 1000;
}

/** Waits for a promise or a time, whichever is first, and throws when called off. */
async function waited(
  done: Promise<void> | undefined,
  timeMs: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  signal?.throwIfAborted();
  const over = oneTime();
  const timer = setTimeout(over.finish, timeMs);
  signal?.addEventListener("abort", over.finish, { once: true });
  try {
    await Promise.race([over.done, ...(done ? [done] : [])]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", over.finish);
  }
  signal?.throwIfAborted();
}

/** Something others wait for that happens once. */
function oneTime(): OneTime {
  let finish: () => void = noop;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { done, finish };
}
