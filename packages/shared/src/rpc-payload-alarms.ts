import { alarms } from "./alarms";

/**
 * Sizes past which a procedure's traffic to a window is worth a warning, in
 * the bytes whoever serves the window counts a message as.
 */
const PAYLOAD_LIMITS = {
  /** One message this large is a procedure sending a whole thing at once. */
  messageBytes: 1_000_000,
  /** This much within a minute is a procedure sending the same thing over. */
  minuteBytes: 10_000_000,
  /**
   * More than `largeMessages` messages this large within a minute is a
   * procedure resending a whole collection on every change, which can stay
   * under `minuteBytes` while sending the same 400 KB again and again.
   */
  largeBytes: 256_000,
  largeMessages: 10,
  /**
   * More streams than this open from one procedure to one window is a
   * subscription made per row, link or tab rather than once.
   */
  procedureStreams: 50,
  /**
   * A window's open streams passing this, and then each doubling of it, is
   * streams that open and never end.
   */
  windowStreams: 200,
};

/** The rolling minute is six ten-second buckets, so a total costs six adds. */
const BUCKET_MS = 10_000;
const BUCKETS = 6;
/** Procedures a window counts apart before the rest share one total. */
const MAX_PATHS = 500;
const OTHER = "(other)";

/** A procedure's rolling minute: one bucket per ten seconds, by epoch. */
type Minute = {
  epoch: number;
  bytes: number;
  messages: number;
  /** Messages over `largeBytes`, and the largest of them. */
  large: number;
  largest: number;
}[];

export type PayloadAlarmOptions = {
  /** The window the port belongs to, named in each warning. */
  window: number;
  warn: (message: string) => void;
  now?: () => number;
  /**
   * The limit on warnings, shared by every window's port in the process, so
   * each kind of warning goes out at most once an hour per procedure.
   */
  gate?: Pick<typeof alarms, "raise">;
  limits?: typeof PAYLOAD_LIMITS;
};

export type PayloadAlarms = ReturnType<typeof createPayloadAlarms>;

/**
 * Counts what one window's RPC port sends and the streams it has open, by
 * procedure, as whoever serves the port tells it, and warns when one
 * message, one rolling minute of a procedure's messages, or how many large
 * messages it sent in that minute is past the limits, and when a procedure
 * or the window has too many streams open. Main and the workspace's host
 * each serve a window a port of their own, so each counts its own.
 */
export function createPayloadAlarms({
  window,
  warn,
  now = Date.now,
  gate = alarms,
  limits = PAYLOAD_LIMITS,
}: PayloadAlarmOptions) {
  const openByPath = new Map<string, number>();
  let openTotal = 0;
  let nextWindowLevel = limits.windowStreams;
  const traffic = new Map<string, Minute>();

  const mostOpen = () =>
    [...openByPath]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([path, open]) => `${path} ${open}`)
      .join(", ");

  const minuteOf = (named: string) => {
    const path = traffic.has(named) || traffic.size < MAX_PATHS ? named : OTHER;
    const known = traffic.get(path);
    if (known) {
      return known;
    }
    const fresh: Minute = Array.from({ length: BUCKETS }, () => ({
      epoch: -1,
      bytes: 0,
      messages: 0,
      large: 0,
      largest: 0,
    }));
    traffic.set(path, fresh);
    return fresh;
  };

  const count = (path: string, bytes: number, at: number) => {
    const minute = minuteOf(path);
    const epoch = Math.floor(at / BUCKET_MS);
    const bucket = minute[epoch % BUCKETS];
    if (bucket && bucket.epoch !== epoch) {
      bucket.epoch = epoch;
      bucket.bytes = 0;
      bucket.messages = 0;
      bucket.large = 0;
      bucket.largest = 0;
    }
    if (bucket) {
      bucket.bytes += bytes;
      bucket.messages += 1;
      if (bytes > limits.largeBytes) {
        bucket.large += 1;
        bucket.largest = Math.max(bucket.largest, bytes);
      }
    }
    let total = 0;
    let messages = 0;
    let large = 0;
    let largest = 0;
    for (const each of minute) {
      if (each.epoch > epoch - BUCKETS) {
        total += each.bytes;
        messages += each.messages;
        large += each.large;
        largest = Math.max(largest, each.largest);
      }
    }
    return { total, messages, large, largest };
  };

  return {
    /** A stream `path` answers opened. */
    opened(path: string) {
      const open = (openByPath.get(path) ?? 0) + 1;
      openByPath.set(path, open);
      openTotal += 1;
      const total = openTotal;
      if (open > limits.procedureStreams) {
        gate.raise(
          `rpc:streams:${path}`,
          () =>
            `RPC streams: ${path} has ${open} streams open to window ${window} (${total} open in all)`,
          warn,
        );
      }
      if (total > nextWindowLevel) {
        const level = nextWindowLevel;
        nextWindowLevel *= 2;
        gate.raise(
          `rpc:window-streams:${window}:${level}`,
          () =>
            `RPC streams: window ${window} has ${total} streams open, past ${level} (most: ${mostOpen()})`,
          warn,
        );
      }
    },

    /** One stream of `path`'s that opened ended. */
    ended(path: string) {
      const open = openByPath.get(path);
      if (open === undefined) {
        // The port closed first.
        return;
      }
      if (open > 1) {
        openByPath.set(path, open - 1);
      } else {
        openByPath.delete(path);
      }
      openTotal -= 1;
    },

    /** A message of `bytes` was sent for `path`. */
    sent(path: string, bytes: number) {
      const { total, messages, large, largest } = count(path, bytes, now());
      if (bytes > limits.messageBytes) {
        gate.raise(
          `rpc:message:${path}`,
          () =>
            `RPC payload: ${path} sent ${megabytes(bytes)} in one message to window ${window} (${messages} ${messages === 1 ? "message" : "messages"}, ${megabytes(total)} in the last minute)`,
          warn,
        );
      }
      if (total > limits.minuteBytes) {
        gate.raise(
          `rpc:minute:${path}`,
          () =>
            `RPC payload: ${path} sent ${megabytes(total)} in ${messages} messages to window ${window} within a minute`,
          warn,
        );
      }
      if (bytes > limits.largeBytes && large > limits.largeMessages) {
        gate.raise(
          `rpc:large:${path}`,
          () =>
            `RPC payload: ${path} sent ${large} messages over ${kilobytes(limits.largeBytes)} to window ${window} within a minute (largest ${kilobytes(largest)})`,
          warn,
        );
      }
    },

    /** How many streams are open. */
    openStreams: () => openTotal,

    /** Forgets the window's counts once its port closes. */
    closed() {
      openByPath.clear();
      openTotal = 0;
      nextWindowLevel = limits.windowStreams;
      traffic.clear();
    },
  };
}

function megabytes(bytes: number) {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function kilobytes(bytes: number) {
  return `${Math.round(bytes / 1_000)} KB`;
}
