import type { WindowPortMessage } from "@instrument-org/workspace/workspace-host-protocol";
import {
  type ClientContext,
  type ClientLink,
  type ClientOptions,
  DynamicLink,
} from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";

/**
 * How long a call waits for a port to the workspace's host process before it
 * fails. A stream called again after its port closed waits with no limit.
 */
const HOST_PORT_WAIT_MS = 60_000;

/** What a call in flight on a port to the host meets when the port closes, as when the host's run ends. */
export class LinkClosedError extends Error {
  constructor() {
    super("The process at the other end of the link went away");
    this.name = "LinkClosedError";
  }
}

/** Wraps each call the link makes, from its wait for a port to its answer. */
type HostLinkInterceptor = (options: {
  next: () => Promise<unknown>;
  path: readonly string[];
}) => Promise<unknown>;

/** A port to the host, as far as the link uses it. */
type HostPort = Pick<
  MessagePort,
  "addEventListener" | "close" | "postMessage" | "start"
>;

/** One port to the host, the link over it, and a signal that fires once it closed or was swapped out. */
type Connection = {
  closed: AbortController;
  link: ClientLink<ClientContext>;
  port: HostPort;
};

function isStream(value: unknown): value is AsyncIterator<unknown, unknown> {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}

/**
 * A link to the workspace in its host process over the port main sent this
 * page for the host's current run (`usePort`). A call made before a port
 * arrives waits for one, and fails after `waitMs` where none does. A port
 * that arrives for a new run takes the place of the one before: a call in
 * flight on a port that closed or was replaced fails with
 * `LinkClosedError` and is never made again, since calls are not
 * idempotent, while a stream the workspace answers with, each a
 * subscription, is called again on the next port that stays open until it
 * answers, however long that port takes to arrive, and goes on from there.
 */
export class HostLink implements ClientLink<ClientContext> {
  #current: Connection | undefined;
  readonly #interceptors: HostLinkInterceptor[];
  readonly #waitMs: number;
  /** Who waits for a port. */
  readonly #waiters = new Set<() => void>();

  constructor({
    interceptors = [],
    waitMs = HOST_PORT_WAIT_MS,
  }: { interceptors?: HostLinkInterceptor[]; waitMs?: number } = {}) {
    this.#interceptors = interceptors;
    this.#waitMs = waitMs;
  }

  /** Makes calls over `port` from now on, in place of the port before. */
  usePort(port: HostPort): void {
    const closed = new AbortController();
    port.addEventListener("close", () => {
      closed.abort(new LinkClosedError());
    });
    const before = this.#current;
    this.#current = { closed, link: new RPCLink({ port }), port };
    port.start();
    if (before) {
      // Aborted here as well as on its `close` event: Chromium fires that
      // only at the other end of a port closed with `close()`.
      before.closed.abort(new LinkClosedError());
      before.port.close();
    }
    for (const wake of this.#waiters) {
      wake();
    }
    this.#waiters.clear();
  }

  call(
    path: readonly string[],
    input: unknown,
    options: ClientOptions<ClientContext>,
  ): Promise<unknown> {
    const run = (index: number): Promise<unknown> => {
      const interceptor = this.#interceptors[index];
      return interceptor
        ? interceptor({ next: () => run(index + 1), path })
        : this.#callAndFollow(path, input, options);
    };
    return run(0);
  }

  async #callAndFollow(
    path: readonly string[],
    input: unknown,
    options: ClientOptions<ClientContext>,
  ): Promise<unknown> {
    const connection = await this.#connection(options.signal);
    const output = await this.#callOn(connection, path, input, options);
    return isStream(output)
      ? this.#following(output, connection, path, input, options)
      : output;
  }

  /**
   * The current port's connection, once one is open that is not `closed`,
   * waiting up to `waitMs` (with no limit where that is `Infinity`).
   */
  async #connection(
    signal: AbortSignal | undefined,
    {
      closed,
      waitMs = this.#waitMs,
    }: { closed?: Connection; waitMs?: number } = {},
  ): Promise<Connection> {
    for (;;) {
      const current = this.#current;
      if (current && current !== closed && !current.closed.signal.aborted) {
        return current;
      }
      signal?.throwIfAborted();
      const arrived = await new Promise<boolean>((resolve) => {
        const settle = (value: boolean) => {
          this.#waiters.delete(wake);
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(value);
        };
        const wake = () => {
          settle(true);
        };
        const onAbort = () => {
          settle(false);
        };
        const timer =
          waitMs === Number.POSITIVE_INFINITY
            ? undefined
            : setTimeout(() => {
                settle(false);
              }, waitMs);
        this.#waiters.add(wake);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      if (!arrived) {
        signal?.throwIfAborted();
        throw new Error(
          "No port to the workspace’s process arrived in time for the call",
        );
      }
    }
  }

  /** Makes the call over `connection`, failing with `LinkClosedError` where the port closes first. */
  async #callOn(
    connection: Connection,
    path: readonly string[],
    input: unknown,
    options: ClientOptions<ClientContext>,
  ): Promise<unknown> {
    const closed = connection.closed.signal;
    try {
      return await connection.link.call(path, input, {
        ...options,
        signal: options.signal
          ? AbortSignal.any([options.signal, closed])
          : closed,
      });
    } catch (error) {
      if (closed.aborted && !options.signal?.aborted) {
        throw closed.reason;
      }
      throw error;
    }
  }

  /** `stream`'s items, then, where its port closes under it, the items of the same call made on the next port. */
  async *#following(
    stream: AsyncIterator<unknown, unknown>,
    connection: Connection,
    path: readonly string[],
    input: unknown,
    options: ClientOptions<ClientContext>,
  ): AsyncGenerator<unknown, unknown> {
    let reading = { connection, stream };
    try {
      for (;;) {
        let result: IteratorResult<unknown, unknown>;
        try {
          result = await reading.stream.next();
        } catch (error) {
          if (
            !reading.connection.closed.signal.aborted ||
            options.signal?.aborted
          ) {
            throw error;
          }
          const again = await this.#callAgain(
            reading.connection,
            path,
            input,
            options,
          );
          if (!isStream(again.output)) {
            return again.output;
          }
          reading = { connection: again.connection, stream: again.output };
          continue;
        }
        if (result.done) {
          return result.value;
        }
        yield result.value;
      }
    } finally {
      // Stops the stream where the reader stopped first; one that ended or
      // failed has stopped already.
      await reading.stream.return?.();
    }
  }

  /**
   * The call made again on the first open port after `closed` that stays
   * open until it answers. The wait for each port has no limit, since a
   * host's restart can outlast `waitMs`; the caller's signal ends it.
   */
  async #callAgain(
    closed: Connection,
    path: readonly string[],
    input: unknown,
    options: ClientOptions<ClientContext>,
  ): Promise<{ connection: Connection; output: unknown }> {
    for (let after = closed; ;) {
      const connection = await this.#connection(options.signal, {
        closed: after,
        waitMs: Number.POSITIVE_INFINITY,
      });
      try {
        return {
          connection,
          output: await this.#callOn(connection, path, input, options),
        };
      } catch (error) {
        if (!(error instanceof LinkClosedError) || options.signal?.aborted) {
          throw error;
        }
        after = connection;
      }
    }
  }
}

/**
 * The port in `event`, where it is the preload's handover of one to the
 * workspace's host process: posted by this page's own window (a frame
 * inside the page posting to it is the source itself), and carrying the
 * nonce the preload gave this page.
 */
export function hostPortOf(
  event: { data: unknown; ports: readonly MessagePort[]; source: unknown },
  { nonce, window }: { nonce: string; window: unknown },
): MessagePort | undefined {
  if (event.source !== window || !isWindowPortMessage(event.data)) {
    return undefined;
  }
  return event.data.nonce === nonce ? event.ports[0] : undefined;
}

function isWindowPortMessage(data: unknown): data is WindowPortMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    "type" in data &&
    data.type === "workspace-port" &&
    "nonce" in data &&
    typeof data.nonce === "string"
  );
}

/**
 * A link that sends `workspace.*` calls to the workspace in its host process
 * (`host`) and every other call to main (`main`).
 */
export function routeWorkspaceToHost({
  host,
  main,
}: {
  host: ClientLink<ClientContext>;
  main: ClientLink<ClientContext>;
}): ClientLink<ClientContext> {
  return new DynamicLink((_options, path) =>
    path[0] === "workspace" ? host : main,
  );
}
