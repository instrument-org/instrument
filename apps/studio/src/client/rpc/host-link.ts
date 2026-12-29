import type { WindowPortMessage } from "@instrument-org/workspace/workspace-host-protocol";
import {
  type ClientContext,
  type ClientLink,
  type ClientOptions,
  DynamicLink,
} from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import type { Query, QueryClient } from "@tanstack/react-query";

/** What a call in flight on a port to the host meets when the port closes, as when the host's run ends. */
export class LinkClosedError extends Error {
  constructor() {
    super("The process at the other end of the link went away");
    this.name = "LinkClosedError";
  }
}

/**
 * What a call to the workspace meets once main said no run of its host
 * process follows (`HostLink.stop`): it fails at once, and nothing gains
 * from making it again until a fresh host's port arrives, as after setup's
 * retried start, which settles `portArrives`.
 */
export class WorkspaceStoppedError extends Error {
  readonly portArrives: Promise<void>;

  constructor(portArrives: Promise<void>) {
    super("No run of the workspace’s process follows");
    this.name = "WorkspaceStoppedError";
    this.portArrives = portArrives;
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
 * arrives waits for one, for as long as main may still send one: once main
 * says no run follows (`stop`), it and every call after fail with
 * `WorkspaceStoppedError`, as does a stream whose port closed. A port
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
  /** Who hears of each port that arrives (`onPort`). */
  readonly #portListeners = new Set<() => void>();
  /** Who hears that no run follows (`onStop`). */
  readonly #stopListeners = new Set<() => void>();
  /** Who hears of `isUp` changing (`onUpChange`). */
  readonly #upListeners = new Set<() => void>();
  /** Set once main said no run follows, and settled by the port that arrives after. */
  #stopped: { portArrives: Promise<void>; settle: () => void } | undefined;
  /** Who waits for a port, or for word that none follows. */
  readonly #waiters = new Set<() => void>();

  constructor({
    interceptors = [],
  }: { interceptors?: HostLinkInterceptor[] } = {}) {
    this.#interceptors = interceptors;
  }

  /** Makes calls over `port` from now on, in place of the port before. */
  usePort(port: HostPort): void {
    const closed = new AbortController();
    port.addEventListener("close", () => {
      closed.abort(new LinkClosedError());
      this.#tellUp();
    });
    const before = this.#current;
    this.#current = { closed, link: new RPCLink({ port }), port };
    this.#stopped?.settle();
    this.#stopped = undefined;
    port.start();
    if (before) {
      this.#close(before);
    }
    this.#wakeWaiters();
    for (const listener of this.#portListeners) {
      listener();
    }
    this.#tellUp();
  }

  /** Whether a call made now goes to a run of the host, over a port still open. */
  get isUp(): boolean {
    return this.#current !== undefined && !this.#current.closed.signal.aborted;
  }

  /** Calls `listener` where `isUp` may have changed, and as main says no run follows; returns what stops that. */
  onUpChange(listener: () => void): () => void {
    this.#upListeners.add(listener);
    return () => {
      this.#upListeners.delete(listener);
    };
  }

  #tellUp(): void {
    for (const listener of this.#upListeners) {
      listener();
    }
  }

  /** Calls `listener` each time a port arrives, once calls go over it; returns what stops that. */
  onPort(listener: () => void): () => void {
    this.#portListeners.add(listener);
    return () => {
      this.#portListeners.delete(listener);
    };
  }

  /** Calls `listener` as main says no run follows; returns what stops that. */
  onStop(listener: () => void): () => void {
    this.#stopListeners.add(listener);
    return () => {
      this.#stopListeners.delete(listener);
    };
  }

  /**
   * Whether a call that failed with `error` would meet something else made
   * again now: it met its port closing (`LinkClosedError`) or none following
   * (`WorkspaceStoppedError`), and a port that arrived since is open, or it
   * met its port closing and main has said since that no run follows.
   */
  hasMovedOnFrom(error: unknown): boolean {
    return error instanceof LinkClosedError
      ? this.isUp || this.#stopped !== undefined
      : error instanceof WorkspaceStoppedError && this.isUp;
  }

  /**
   * Main said no run of the host process follows: every call waiting for a
   * port, and each one after, fails. The last run's port is closed here,
   * since main's word can arrive before the port's own `close`.
   */
  stop(): void {
    const isFirstWord = this.#stopped === undefined;
    if (!this.#stopped) {
      let settle: () => void = () => undefined;
      const portArrives = new Promise<void>((resolve) => {
        settle = resolve;
      });
      this.#stopped = { portArrives, settle };
    }
    if (this.#current) {
      this.#close(this.#current);
      this.#current = undefined;
    }
    this.#wakeWaiters();
    this.#tellUp();
    if (isFirstWord) {
      for (const listener of this.#stopListeners) {
        listener();
      }
    }
  }

  /** Lets go of `connection`: a call in flight on it fails with `LinkClosedError`. */
  #close({ closed, port }: Connection): void {
    // Aborted here as well as on its `close` event: Chromium fires that
    // only at the other end of a port closed with `close()`.
    closed.abort(new LinkClosedError());
    port.close();
  }

  #wakeWaiters(): void {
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

  /** The current port's connection, once one is open that is not `closed`, waiting until one is or main says none follows. */
  async #connection(
    signal: AbortSignal | undefined,
    closed?: Connection,
  ): Promise<Connection> {
    for (;;) {
      const current = this.#current;
      if (current && current !== closed && !current.closed.signal.aborted) {
        return current;
      }
      signal?.throwIfAborted();
      if (this.#stopped) {
        throw new WorkspaceStoppedError(this.#stopped.portArrives);
      }
      await new Promise<void>((resolve) => {
        const settle = () => {
          this.#waiters.delete(settle);
          signal?.removeEventListener("abort", settle);
          resolve();
        };
        this.#waiters.add(settle);
        signal?.addEventListener("abort", settle, { once: true });
      });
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
   * open until it answers.
   */
  async #callAgain(
    closed: Connection,
    path: readonly string[],
    input: unknown,
    options: ClientOptions<ClientContext>,
  ): Promise<{ connection: Connection; output: unknown }> {
    for (let after = closed; ;) {
      const connection = await this.#connection(options.signal, after);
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
 * Fetches again every query on screen, whatever its key, whose last read
 * failed because a run of the host ended under it (`LinkClosedError`) or none
 * followed (`WorkspaceStoppedError`), once a port to a later run is open:
 * the query's call was never made again, and a one-shot read would
 * otherwise stay failed until its next mount. One a run ended under is
 * fetched again too once none follows, so that it fails with
 * `WorkspaceStoppedError`, which a screen shows as such. That is each time a
 * port arrives or none follows, for the reads that failed before it, and
 * each time a read's failure is recorded after one did, as when the port
 * that took the place of an open one cut off a read whose error reaches the
 * cache later. A failure is followed once per query, and a mutation never
 * again. Returns what stops that.
 */
export function refetchCutOffQueries(
  link: HostLink,
  queryClient: QueryClient,
): () => void {
  /** The failure each query was last fetched again after. */
  const followed = new WeakMap<Query, unknown>();
  const refetch = (query: Query) => {
    followed.set(query, query.state.error);
    void queryClient.refetchQueries({
      exact: true,
      queryKey: query.queryKey,
      type: "active",
    });
  };
  const stopFollowing = link.onUpChange(() => {
    for (const query of queryClient.getQueryCache().findAll({
      predicate: ({ state }) =>
        state.status === "error" && link.hasMovedOnFrom(state.error),
      type: "active",
    })) {
      refetch(query);
    }
  });
  const stopCache = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "error") {
      return;
    }
    const query = queryClient.getQueryCache().get(event.query.queryHash);
    if (
      query?.isActive() &&
      followed.get(query) !== query.state.error &&
      link.hasMovedOnFrom(query.state.error)
    ) {
      refetch(query);
    }
  });
  return () => {
    stopFollowing();
    stopCache();
  };
}

/**
 * What `event` says of this page's port to the workspace's host process,
 * where it is the preload's handover of main's word: posted by this page's
 * own window (a frame inside the page posting to it is the source itself),
 * and carrying the nonce the preload gave this page. A port for a run of the
 * host, or `stopped` once no run follows.
 */
export function hostPortOf(
  event: { data: unknown; ports: readonly MessagePort[]; source: unknown },
  { nonce, window }: { nonce: string; window: unknown },
): MessagePort | "stopped" | undefined {
  if (
    event.source !== window ||
    !isWindowPortMessage(event.data) ||
    event.data.nonce !== nonce
  ) {
    return undefined;
  }
  return event.data.type === "workspace-stopped" ? "stopped" : event.ports[0];
}

function isWindowPortMessage(data: unknown): data is WindowPortMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    "type" in data &&
    (data.type === "workspace-port" || data.type === "workspace-stopped") &&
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
