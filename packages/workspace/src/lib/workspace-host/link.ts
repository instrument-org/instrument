import {
  createORPCClient,
  mapEventIterator,
  type NestedClient,
} from "@orpc/client";
import {
  onMessagePortClose,
  RPCLink,
  type SupportedMessagePort,
} from "@orpc/client/message-port";
import { type AnyRouter } from "@orpc/server";
import { RPCHandler } from "@orpc/server/message-port";

/**
 * The options every link and handler over a port takes. An empty transfer
 * list makes oRPC post a message as a structured clone, not as encoded
 * text: binary data (`Uint8Array`) is copied once and arrives as itself.
 * Electron's `MessagePortMain` transfers ports only, so nothing is ever
 * transferred.
 *
 * The messages posted encoded are a call or answer whose body is a stream
 * or holds a `Blob`: oRPC 1.17.3 would post the stream object, or the
 * `FormData` it puts a `Blob` in, inside a structured clone, which fails (an
 * answer that fails to post never arrives). Its encoding marks a stream body
 * and leaves it out, and writes form data as bytes. The stream's items follow
 * as messages of their own, each a structured clone.
 */
export const LINK_OPTIONS = {
  experimental_transfer: (message: readonly unknown[]): object[] | null => {
    const payload = message[2];
    return typeof payload === "object" &&
      payload !== null &&
      "body" in payload &&
      (isStream(payload.body) ||
        payload.body instanceof FormData ||
        payload.body instanceof Blob)
      ? null
      : [];
  },
} as const;

/** What a call in flight on a link meets when the link's port closes, as when the process at the other end ends. */
export class LinkClosedError extends Error {
  constructor() {
    super("The process at the other end of the link went away");
    this.name = "LinkClosedError";
  }
}

/** The calling side of a link: its client, and a signal that fires when its port closes. */
export interface Link<C> {
  client: C;
  closed: AbortSignal;
}

/** Wraps each call a link makes or serves (`wire-error.ts` has the ones that carry errors). */
export type LinkInterceptor = (options: {
  next: () => Promise<unknown>;
}) => Promise<unknown>;

/** Wraps each call a port serves, knowing which procedure it is and when its caller gave up on it. */
export type ServedCallInterceptor = (options: {
  next: () => Promise<unknown>;
  /** The procedure called, by its path in the router. */
  path: readonly string[];
  /** Aborts once the caller gave up on the call. */
  signal?: AbortSignal;
}) => Promise<unknown>;

/** Whether `port` has to be started before it delivers messages: Electron's `MessagePortMain`, and Node's. */
function isStartable(
  port: SupportedMessagePort,
): port is SupportedMessagePort & { start(): void } {
  return "start" in port && typeof port.start === "function";
}

function startPort(port: SupportedMessagePort): void {
  if (isStartable(port)) {
    port.start();
  }
}

function closedSignal(port: SupportedMessagePort): AbortSignal {
  const closing = new AbortController();
  onMessagePortClose(port, () => {
    closing.abort(new LinkClosedError());
  });
  return closing.signal;
}

/** Whether `value` is an answer that streams (an oRPC event iterator). */
export function isStream(
  value: unknown,
): value is AsyncIteratorObject<unknown> {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}

/**
 * A client of the router served at the other end of `port`
 * (`serveOnPort`), over Electron's `MessagePortMain` or Node's
 * `MessagePort`. Once the port closes, every call in flight and every
 * stream being read fails with `LinkClosedError`, as does every call after,
 * and `closed` fires. A call whose own signal aborts fails with the
 * signal's reason, and the serving side sees its signal abort.
 */
export function overPort<C extends NestedClient<Record<never, never>>>(
  port: SupportedMessagePort,
  { interceptors = [] }: { interceptors?: LinkInterceptor[] } = {},
): Link<C> {
  const closed = closedSignal(port);
  /** The error a call meets, as `LinkClosedError` where the port closing ended it. */
  const failure = (error: unknown, signal: AbortSignal | undefined): unknown =>
    closed.aborted && !signal?.aborted ? closed.reason : error;
  const link = new RPCLink({
    ...LINK_OPTIONS,
    interceptors: [
      async (options) => {
        const { signal } = options;
        // A request on a closed port would wait for an answer forever.
        closed.throwIfAborted();
        let output: unknown;
        try {
          output = await options.next();
        } catch (error) {
          throw failure(error, signal);
        }
        return isStream(output)
          ? mapEventIterator(output, {
              error: (error) => Promise.resolve(failure(error, signal)),
              value: (item) => Promise.resolve(item),
            })
          : output;
      },
      ...interceptors,
    ],
    port,
  });
  startPort(port);
  return {
    // oRPC's client is a proxy typed only by what it is asked for.
    client: createORPCClient<C>(link),
    closed,
  };
}

/**
 * Serves `router` to the client at the other end of `port` (`overPort`),
 * each call with `context`. Once the port closes, every call being served
 * sees its signal abort, and the signal this returns fires.
 */
export function serveOnPort(
  router: AnyRouter,
  port: SupportedMessagePort,
  context: object,
  { interceptors = [] }: { interceptors?: ServedCallInterceptor[] } = {},
): { closed: AbortSignal } {
  const closed = closedSignal(port);
  new RPCHandler(router, {
    ...LINK_OPTIONS,
    clientInterceptors: interceptors,
  }).upgrade(port, { context });
  startPort(port);
  return { closed };
}
