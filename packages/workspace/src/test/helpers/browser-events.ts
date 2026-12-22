import { createEventStream } from "../../lib/event-stream";
import {
  type BrowserConfig,
  type BrowserEvent,
  type BrowserTargetId,
} from "../../types";

/**
 * `BrowserConfig.events` over a test's own listeners: `subscribe` is called
 * as the stream is asked for, and what stops it when the stream's signal
 * aborts. `onTitle` is given only where the stream asks for titles.
 */
export function eventsOf(
  subscribe: (
    targetId: BrowserTargetId,
    onDetach: () => void,
    onEvent: (method: string, params: unknown, frameSession?: string) => void,
    onTitle?: () => void,
  ) => () => void,
): BrowserConfig["events"] {
  return (targetId, signal, options) => {
    const { end, push, stream } = createEventStream<BrowserEvent>(signal);
    const stop = subscribe(
      targetId,
      () => {
        push({ type: "detached" });
        end();
      },
      (method, params, frameSession) => {
        push(
          frameSession === undefined
            ? { method, params, type: "cdp" }
            : { frameSession, method, params, type: "cdp" },
        );
      },
      options?.titles
        ? () => {
            push({ type: "title" });
          }
        : undefined,
    );
    signal.addEventListener("abort", stop, { once: true });
    return Promise.resolve(stream);
  };
}

/**
 * `BrowserConfig.whenTargetDestroyed` over a test's own listener: `listen`
 * is called as it is asked, and what stops it when its signal aborts.
 */
export function whenDestroyedOf(
  listen: (targetId: BrowserTargetId, listener: () => void) => () => void,
): BrowserConfig["whenTargetDestroyed"] {
  return (targetId, signal) =>
    new Promise((resolve) => {
      const stop = listen(targetId, resolve);
      signal.addEventListener("abort", stop, { once: true });
    });
}
