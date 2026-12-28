import { readRetryAfterMs } from "@instrument-org/shared/retry-after";
import {
  createServicePace,
  HeldTooLongError,
  type Place,
  type ServicePace,
} from "@instrument-org/shared/service-pace";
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
 * the others follow once it is taken (`ServicePace`). A refused request was
 * not carried out, so sending it again repeats nothing.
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

interface AppPace {
  /** Each call waiting for one of the places, oldest first. */
  line: (() => void)[];
  requests: ServicePace;
  running: number;
}

const paces = new Map<string, AppPace>();
const waits: (AppWait & { at: number; sessionId: StoreId.Session })[] = [];

function paceOf(slug: string): AppPace {
  let pace = paces.get(slug);
  if (!pace) {
    pace = { line: [], requests: createServicePace(), running: 0 };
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
      send: async (request) =>
        (await sendOnce(pace.requests.enterNow(), request)).response,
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
          let place: Place;
          try {
            place = await pace.requests.enter({
              longestHoldMs: HOLD_LIMIT_MS - heldMs,
              signal,
            });
          } catch (error) {
            throw error instanceof HeldTooLongError
              ? new AppPausedError(call.slug, error.leftMs)
              : error;
          } finally {
            heldMs += Date.now() - from;
          }
          const { pausedUntil, response } = await sendOnce(place, request);
          if (
            pausedUntil === undefined ||
            pausedUntil - Date.now() > HOLD_LIMIT_MS - heldMs
          ) {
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

async function standInLine(pace: AppPace, signal?: AbortSignal): Promise<void> {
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
function stepOut(pace: AppPace, goes: () => void): boolean {
  const at = pace.line.indexOf(goes);
  if (at === -1) {
    return false;
  }
  pace.line.splice(at, 1);
  return true;
}

/** Gives a finished call's place to the next in line. */
function leaveLine(pace: AppPace): void {
  const next = pace.running <= CALLS_AT_ONCE ? pace.line.shift() : undefined;
  if (next) {
    next();
  } else {
    pace.running--;
  }
}

/** Sends a request in its place, and tells the pace of the app's answer. */
async function sendOnce(
  place: Place,
  request: () => Promise<Response>,
): Promise<{ pausedUntil?: number; response: Response }> {
  try {
    const response = await request();
    if (response.status !== 429) {
      place.taken();
      return { response };
    }
    const body = await response.text().catch(() => "");
    const named = namedPause(response.headers, body);
    const pausedUntil = place.refused({
      waitMs: (inARow) =>
        Math.max(
          named ?? UNNAMED_PAUSE_MS,
          inARow === 1 ? 0 : UNNAMED_PAUSE_MS * 2 ** (inARow - 1),
        ),
      why: "too-many-lately",
    });
    return { pausedUntil, response: new Response(body, response) };
  } finally {
    place.leave();
  }
}

/**
 * How long a refusal asks for: its headers, or the `retry_after` seconds some
 * services put in the body.
 */
function namedPause(headers: Headers, body: string): number | undefined {
  const named = readRetryAfterMs(headers);
  if (named !== undefined) {
    return named;
  }
  const seconds = /"retry_after"\s*:\s*"?(\d+(?:\.\d+)?)/.exec(body)?.[1];
  return seconds === undefined ? undefined : Number(seconds) * 1000;
}

/** Waits for a promise or a time, whichever is first, and throws when called off. */
async function waited(
  done: Promise<void>,
  timeMs: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  signal?.throwIfAborted();
  const over = oneTime();
  const timer = setTimeout(over.finish, timeMs);
  signal?.addEventListener("abort", over.finish, { once: true });
  try {
    await Promise.race([over.done, done]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", over.finish);
  }
  signal?.throwIfAborted();
}

/** Something others wait for that happens once. */
function oneTime(): { done: Promise<void>; finish: () => void } {
  let finish: () => void = noop;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { done, finish };
}
