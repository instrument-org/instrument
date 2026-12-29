import {
  createPayloadAlarms,
  type PayloadAlarmOptions,
} from "@instrument-org/shared/rpc-payload-alarms";

import { createScopedLogger } from "@/electron-main/lib/electron-logger";

/**
 * Calls a window can have waiting on an answer before the one idle longest is
 * forgotten, so the cap drops calls that ended without a frame saying so.
 * Streams are followed apart from these, so requests never push one out.
 */
const MAX_CALLS = 1_000;
/**
 * Streams a window can have open before the one opened first stops being
 * followed. Nothing said it ended, so it stays counted as open under its
 * procedure until the port closes, and what it sends later counts as
 * `(unknown)`. A window only gets here well past the stream warnings.
 */
const MAX_STREAMS = 4_000;
/** How much of a frame is read to find its id, type and path. */
const HEAD_CHARS = 512;

/** What a frame is counted under when its call is not known. */
const UNKNOWN = "(unknown)";

/**
 * The opening of an oRPC message-port frame, which `@orpc/standard-server-peer`
 * writes as JSON with the keys in this order: the call's id, its type when not
 * a request or response (3 an event of a stream, 4 an abort), then the
 * payload, which opens with the request's path or the event's kind.
 */
const FRAME_HEAD =
  /^\{"i":"([^"]{1,64})"(?:,"t":(\d))?(?:,"p":\{"(?:u":"([^"]{1,300})"|e":"(\w{1,16})"))?/;
const EVENT_STREAM = '"text/event-stream"';

type Frame = {
  id: string;
  type: number | undefined;
  /** The procedure a request calls, from its URL path. */
  path: string | undefined;
  /** An event's kind: `message`, `error` or `done`. */
  event: string | undefined;
  /** Whether a response opens a stream rather than answering the call. */
  opensStream: boolean;
};

/** Reads a frame's head, or nothing for a frame this does not know. */
export function readFrameHead(data: unknown): Frame | undefined {
  const head =
    typeof data === "string"
      ? data.slice(0, HEAD_CHARS)
      : data instanceof ArrayBuffer
        ? new TextDecoder().decode(
            new Uint8Array(data, 0, Math.min(HEAD_CHARS, data.byteLength)),
          )
        : undefined;
  if (head === undefined) {
    return undefined;
  }
  const match = FRAME_HEAD.exec(head);
  if (!match?.[1]) {
    return undefined;
  }
  const [, id, type, url, event] = match;
  return {
    id,
    type: type === undefined ? undefined : Number(type),
    path: url?.replace(/^\/+/, "").replaceAll("/", "."),
    event,
    opensStream: type === undefined && head.includes(EVENT_STREAM),
  };
}

/** A frame's size: its string length or its byte length, else nothing. */
function sizeOf(data: unknown) {
  if (typeof data === "string") {
    return data.length;
  }
  return data instanceof ArrayBuffer ? data.byteLength : 0;
}

/**
 * Counts what one window's RPC port sends, by procedure, reading each frame
 * for the call it is of, and warns past the limits (`createPayloadAlarms`).
 * A message's size is its frame's string length, which for the mostly ASCII
 * JSON oRPC sends is its size in bytes.
 * Observation only: every method swallows its own failures.
 */
export function createPayloadMeter(options: PayloadAlarmOptions) {
  const counts = createPayloadAlarms(options);
  /** Calls waiting on an answer by id, the one idle longest first. */
  const calls = new Map<string, string>();
  /** Open streams by id, the one opened first first. */
  const streams = new Map<string, string>();

  const openStream = (id: string, path: string) => {
    streams.set(id, path);
    if (streams.size > MAX_STREAMS) {
      const first = streams.keys().next();
      if (!first.done) {
        streams.delete(first.value);
      }
    }
    counts.opened(path);
  };

  const endStream = (id: string) => {
    const path = streams.get(id);
    if (path === undefined) {
      return;
    }
    streams.delete(id);
    counts.ended(path);
  };

  return {
    /** Notes the procedure a request from the window calls, by its id. */
    received(data: unknown) {
      try {
        const frame = readFrameHead(data);
        if (!frame) {
          return;
        }
        if (frame.type === 4) {
          calls.delete(frame.id);
          endStream(frame.id);
          return;
        }
        if (frame.type === undefined && frame.path) {
          calls.delete(frame.id);
          endStream(frame.id);
          calls.set(frame.id, frame.path);
          if (calls.size > MAX_CALLS) {
            const idlest = calls.keys().next();
            if (!idlest.done) {
              calls.delete(idlest.value);
            }
          }
        }
      } catch {
        // A frame this cannot read costs the count, not the call.
      }
    },

    /** Counts a message sent to the window, and warns past a limit. */
    sent(data: unknown) {
      try {
        const bytes = sizeOf(data);
        const frame = readFrameHead(data);
        let path = UNKNOWN;
        if (frame) {
          const ends =
            frame.type === 4 ||
            (frame.type === 3 && frame.event !== "message") ||
            (frame.type === undefined && !frame.opensStream);
          const stream = streams.get(frame.id);
          const call = calls.get(frame.id);
          if (stream !== undefined) {
            path = stream;
            if (ends) {
              endStream(frame.id);
            }
          } else if (call !== undefined) {
            path = call;
            calls.delete(frame.id);
            if (frame.type === undefined && frame.opensStream) {
              openStream(frame.id, call);
            } else if (!ends) {
              calls.set(frame.id, call);
            }
          }
        }
        counts.sent(path, bytes);
      } catch {
        // Counting never gets in the way of the message, which has gone.
      }
    },

    /** How many calls and streams the meter is following, for tests. */
    openCalls: () => calls.size + streams.size,

    /** How many streams are open, for tests. */
    openStreams: counts.openStreams,

    /** Forgets the window's calls and counts once its port closes. */
    closed() {
      calls.clear();
      streams.clear();
      counts.closed();
    },
  };
}

/** The part of Electron's `MessagePortMain` the meter uses. */
type RPCPort = {
  postMessage(message: unknown, transfer?: never): void;
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  on(event: "close", listener: () => void): unknown;
};

const log = createScopedLogger("rpc");

/**
 * Meters what the RPC router sends a window over its port, for the "RPC
 * payload" warnings. Call before the router takes the port. Each message is
 * handed to the port first and counted after, so counting can neither hold
 * one back nor change it.
 */
export function meterRPCPayloads(
  port: RPCPort,
  window: number,
  options: Omit<PayloadAlarmOptions, "window" | "warn"> & {
    warn?: (message: string) => void;
  } = {},
) {
  const meter = createPayloadMeter({
    window,
    ...options,
    warn: options.warn ?? ((message) => log.warn(message)),
  });
  const post = port.postMessage.bind(port);
  port.postMessage = (...args) => {
    post(...args);
    try {
      meter.sent(args[0]);
    } catch {
      // `sent` catches its own; this is for a meter that one day does not.
    }
  };
  port.on("message", (event) => {
    meter.received(event.data);
  });
  port.on("close", () => {
    meter.closed();
  });
  return meter;
}
