import { type CaptureExceptionFunction } from "@instrument-org/shared";
import { type Breadcrumb } from "@instrument-org/shared/exceptions";
import { type PayloadAlarms } from "@instrument-org/shared/rpc-payload-alarms";
import { mapEventIterator } from "@orpc/client";

import { isStream, type ServedCallInterceptor } from "./link";

/**
 * What the host notes of the calls its ports serve, as main notes the calls
 * a window makes of it (`rpc/initialize.ts` in Studio): which ran during a
 * stall of the host's thread (`watchHostStalls`), the last ones as
 * breadcrumbs for an exception the host captures, and how much each
 * procedure sends a window.
 */

/** Procedures being served now, by call, so two calls of one path count twice. */
const running = new Map<symbol, string>();
/**
 * Every procedure that started or settled since the stall monitor's last
 * tick: the moments a handler's own code runs on this thread. A handler that
 * blocks in a synchronous call has usually settled by the time the late tick
 * runs, so what is in flight then would leave out the one that stalled.
 */
let ranSinceTick = new Set<string>();

/** Notes a call while it is served, for the stall monitor. A stream counts until it is handed back. */
export const trackCallsForStalls: ServedCallInterceptor = async ({
  next,
  path,
}) => {
  const call = Symbol();
  const dotted = path.join(".");
  running.set(call, dotted);
  ranSinceTick.add(dotted);
  try {
    return await next();
  } finally {
    running.delete(call);
    ranSinceTick.add(dotted);
  }
};

/**
 * The procedures that ran since the last time this was asked, and those
 * still in flight, for the stall monitor's tick; starts the next count.
 */
export function callsSinceTick(): { inFlight: string[]; ran: Set<string> } {
  const ran = ranSinceTick;
  ranSinceTick = new Set();
  return { inFlight: [...running.values()], ran };
}

/** How many calls the host keeps as breadcrumbs. */
const MAX_BREADCRUMBS = 50;

/** How long one breadcrumb's message may be, as main keeps its own (`breadcrumbs.ts` in Studio). */
const MAX_MESSAGE_LENGTH = 500;

const breadcrumbs: Breadcrumb[] = [];

/** Live subscriptions and event streams open once and stay open, so their opening is noted only when it fails. */
const STREAM_SEGMENTS = new Set(["events", "live"]);

function addBreadcrumb(crumb: Breadcrumb) {
  breadcrumbs.push({
    ...crumb,
    message:
      crumb.message.length > MAX_MESSAGE_LENGTH
        ? `${crumb.message.slice(0, MAX_MESSAGE_LENGTH)}…`
        : crumb.message,
  });
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS);
  }
}

/** Notes each call served with how it ended and how long it took, as a breadcrumb. */
export const breadcrumbCalls: ServedCallInterceptor = async ({
  next,
  path,
}) => {
  const startedAt = performance.now();
  const dotted = path.join(".");
  const took = () => Math.round(performance.now() - startedAt);
  try {
    const output = await next();
    if (!path.some((segment) => STREAM_SEGMENTS.has(segment))) {
      addBreadcrumb({
        category: "host.rpc",
        data: { durationMs: took(), path: dotted },
        level: "info",
        message: `${dotted} ok`,
        timestamp: Date.now(),
      });
    }
    return output;
  } catch (error) {
    addBreadcrumb({
      category: "host.rpc",
      data: { durationMs: took(), path: dotted },
      level: "error",
      message: `${dotted} failed: ${error instanceof Error ? error.message : String(error)}`,
      timestamp: Date.now(),
    });
    throw error;
  }
};

/**
 * `capture` with the host's last calls added to each capture's
 * breadcrumbs, which main puts beside its own in the exception's event.
 */
export function withCallBreadcrumbs(
  capture: CaptureExceptionFunction,
): CaptureExceptionFunction {
  return (error, context) => {
    capture(error, {
      ...context,
      breadcrumbs: [...(context?.breadcrumbs ?? []), ...breadcrumbs],
    });
  };
}

/** Procedures counted apart before the rest share one total. */
const MAX_PATHS = 500;
/** What a procedure past `MAX_PATHS` is counted under. */
const OTHER = "(other)";
/** How many values of one answer are counted before the rest of it is left out. */
const MAX_VALUES = 50_000;

/** What each procedure sent since the totals were last logged. */
let sent = new Map<string, { bytes: number; messages: number }>();

/**
 * About how many bytes `value` takes as a message: text by its length,
 * binary data by its size, and every other value and key a few bytes. A
 * value past `MAX_VALUES` values is counted that far, which is enough to
 * show it is large.
 */
export function estimatedBytes(value: unknown): number {
  let bytes = 0;
  let counted = 0;
  const waiting: unknown[] = [value];
  while (waiting.length > 0 && counted < MAX_VALUES) {
    const each = waiting.pop();
    counted++;
    if (typeof each === "string") {
      bytes += each.length;
    } else if (ArrayBuffer.isView(each) || each instanceof ArrayBuffer) {
      bytes += each.byteLength;
    } else if (each instanceof Blob) {
      bytes += each.size;
    } else if (each instanceof Map) {
      for (const entry of each) {
        waiting.push(entry);
      }
    } else if (each instanceof Set || Array.isArray(each)) {
      for (const child of each) {
        waiting.push(child);
      }
    } else if (typeof each === "object" && each !== null) {
      for (const [key, child] of Object.entries(each)) {
        bytes += key.length;
        waiting.push(child);
      }
    } else {
      bytes += 8;
    }
  }
  return bytes;
}

function count(path: string, bytes: number) {
  const key = sent.has(path) || sent.size < MAX_PATHS ? path : OTHER;
  const totals = sent.get(key) ?? { bytes: 0, messages: 0 };
  totals.bytes += bytes;
  totals.messages += 1;
  sent.set(key, totals);
}

/**
 * Adds up what each call's answer, and each item of a stream it answers,
 * sends the caller, by procedure, and tells one window's `alarms` of each
 * and of the streams it has open, for the warnings main's own port to that
 * window gives (`rpc-payloads.ts` in Studio).
 */
export function meterPayloads(alarms: PayloadAlarms): ServedCallInterceptor {
  return async ({ next, path }) => {
    const output = await next();
    const dotted = path.join(".");
    const note = (value: unknown) => {
      const bytes = estimatedBytes(value);
      count(dotted, bytes);
      alarms.sent(dotted, bytes);
    };
    if (!isStream(output)) {
      note(output);
      return output;
    }
    alarms.opened(dotted);
    return mapEventIterator(
      whenOver(output, () => {
        alarms.ended(dotted);
      }),
      {
        error: (error) => Promise.resolve(error),
        value: (item) => {
          note(item);
          return Promise.resolve(item);
        },
      },
    );
  };
}

/**
 * `stream`, calling `over` once it ends. `mapEventIterator` returns the
 * iterator it reads however that comes: read to its end, failed, or given up
 * by the caller.
 */
function whenOver(
  stream: AsyncIteratorObject<unknown>,
  over: () => void,
): AsyncIteratorObject<unknown> {
  const watched: AsyncIteratorObject<unknown> = {
    [Symbol.asyncDispose]: async () => {
      await watched.return?.();
    },
    [Symbol.asyncIterator]: () => watched,
    next: () => stream.next(),
    return: async (value) => {
      over();
      return (await stream.return?.(value)) ?? { done: true, value };
    },
  };
  return watched;
}

/** How often the payload totals are logged. */
const PAYLOAD_LOG_EVERY_MS = 5 * 60_000;

/** How many procedures the payload line names, the largest first. */
const PAYLOAD_LOG_PATHS = 5;

/**
 * Logs what the procedures sent their callers every `everyMs`, the largest
 * few by bytes, and starts the next totals; says nothing when nothing was
 * sent. Gives back the function that stops it.
 */
export function logPayloadTotals(
  log: (line: string) => void,
  everyMs = PAYLOAD_LOG_EVERY_MS,
): () => void {
  const timer = setInterval(() => {
    const totals = sent;
    sent = new Map();
    if (totals.size === 0) {
      return;
    }
    const largest = [...totals]
      .toSorted(([, a], [, b]) => b.bytes - a.bytes)
      .slice(0, PAYLOAD_LOG_PATHS)
      .map(
        ([path, { bytes, messages }]) =>
          `${path} ${kilobytes(bytes)} in ${messages} ${messages === 1 ? "message" : "messages"}`,
      );
    log(
      `RPC payload: sent in the last ${Math.round(everyMs / 60_000)} min, largest first: ${largest.join(", ")}`,
    );
  }, everyMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}

function kilobytes(bytes: number) {
  return `${Math.round(bytes / 1_000)} KB`;
}
