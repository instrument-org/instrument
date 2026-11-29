import { alarms } from "@instrument-org/shared/alarms";
import {
  AsyncIteratorClass,
  EventPublisher,
  type EventPublisherSubscribeIteratorOptions,
} from "@orpc/server";

/**
 * oRPC's `EventPublisher`, warning when a subscriber falls so far behind
 * that an event is dropped. An iterator subscription keeps what arrives
 * while its subscriber is still busy, up to `maxBufferedEvents`, and drops
 * the oldest past that with no error, so a lost wake or tab ask shows up
 * only as something that never happened. The iterator form is oRPC's own
 * (`@orpc/shared` `EventPublisher.subscribe`), with the drop counted; a
 * listener subscription never buffers.
 */
export class EventPublisherWithDropAlarm<
  // oxlint-disable-next-line typescript/no-explicit-any -- oRPC's own constraint, which an interface of events meets and `unknown` does not
  T extends Record<PropertyKey, any>,
> extends EventPublisher<T> {
  readonly #maxBufferedEvents: number;
  readonly #name: string;

  constructor({
    maxBufferedEvents,
    name,
  }: {
    maxBufferedEvents: number;
    /** What the warning calls this publisher. */
    name: string;
  }) {
    super({ maxBufferedEvents });
    this.#maxBufferedEvents = maxBufferedEvents;
    this.#name = name;
  }

  override subscribe<K extends keyof T>(
    event: K,
    listener: (payload: T[K]) => void,
  ): () => void;
  override subscribe<K extends keyof T>(
    event: K,
    options?: EventPublisherSubscribeIteratorOptions,
  ): AsyncGenerator<T[K]> & AsyncIteratorObject<T[K]>;
  override subscribe<K extends keyof T>(
    event: K,
    listenerOrOptions?:
      | ((payload: T[K]) => void)
      | EventPublisherSubscribeIteratorOptions,
  ): (() => void) | (AsyncGenerator<T[K]> & AsyncIteratorObject<T[K]>) {
    if (typeof listenerOrOptions === "function") {
      return super.subscribe(event, listenerOrOptions);
    }
    const signal = listenerOrOptions?.signal;
    const maxBufferedEvents =
      listenerOrOptions?.maxBufferedEvents ?? this.#maxBufferedEvents;
    signal?.throwIfAborted();
    const bufferedEvents: T[K][] = [];
    const pullResolvers: [
      (result: IteratorResult<T[K]>) => void,
      (reason: unknown) => void,
    ][] = [];
    const unsubscribe = super.subscribe(event, (payload: T[K]) => {
      const resolver = pullResolvers.shift();
      if (resolver) {
        resolver[0]({ done: false, value: payload });
        return;
      }
      bufferedEvents.push(payload);
      if (bufferedEvents.length > maxBufferedEvents) {
        bufferedEvents.shift();
        alarms.raise(
          `rpc:events-dropped:${this.#name}:${String(event)}`,
          () =>
            `Events dropped: a subscriber to ${this.#name} "${String(event)}" fell ${maxBufferedEvents} events behind, and the oldest was dropped`,
          console.warn,
        );
      }
    });
    const abortListener = () => {
      unsubscribe();
      for (const [, reject] of pullResolvers) {
        reject(signal?.reason);
      }
      pullResolvers.length = 0;
      bufferedEvents.length = 0;
    };
    signal?.addEventListener("abort", abortListener, { once: true });
    return new AsyncIteratorClass<T[K]>(
      async () => {
        if (signal?.aborted) {
          throw signal.reason;
        }
        if (bufferedEvents.length > 0) {
          // oxlint-disable-next-line typescript/no-non-null-assertion -- checked non-empty just above
          return { done: false, value: bufferedEvents.shift()! };
        }
        return new Promise<IteratorResult<T[K]>>((resolve, reject) => {
          pullResolvers.push([resolve, reject]);
        });
      },
      async () => {
        unsubscribe();
        signal?.removeEventListener("abort", abortListener);
        for (const [resolve] of pullResolvers) {
          resolve({ done: true, value: undefined });
        }
        pullResolvers.length = 0;
        bufferedEvents.length = 0;
      },
    );
  }
}
