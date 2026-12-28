import { DocumentChangedError } from "../../lib/document-changed-error";
import { createEventStream } from "../../lib/event-stream";
import {
  type BrowserConfig,
  type BrowserEvent,
  type BrowserTargetId,
  type JudgedDocument,
} from "../../types";

/**
 * `BrowserConfig.events`, or `attach` where `documentOf` answers the document
 * each event came in, over a test's own listeners: `subscribe` is called as
 * the stream is asked for, and what stops it when the stream's signal aborts.
 */
export function eventsOf(
  subscribe: (
    targetId: BrowserTargetId,
    onDetach: () => void,
    onEvent: (method: string, params: unknown, frameSession?: string) => void,
    onTitle: () => void,
  ) => () => void,
  documentOf?: (targetId: BrowserTargetId) => string | undefined,
): BrowserConfig["events"] {
  return (targetId, signal) => {
    const { end, push, stream } = createEventStream<BrowserEvent>(signal);
    const stop = subscribe(
      targetId,
      () => {
        push({ type: "detached" });
        end();
      },
      (method, params, frameSession) => {
        const url = documentOf?.(targetId);
        push({
          ...(documentOf && { document: url === undefined ? {} : { url } }),
          ...(frameSession !== undefined && { frameSession }),
          method,
          params,
          type: "cdp",
        });
      },
      () => {
        push({ type: "title" });
      },
    );
    signal.addEventListener("abort", stop, { once: true });
    return Promise.resolve(stream);
  };
}

/**
 * `BrowserConfig.sendCommand` over a test's own `send`, refusing a command
 * judged against another document than `documentOf` its target, as main does
 * (`DocumentChangedError`). `send` is called with the arguments a command
 * had before it was judged.
 */
export function judgingBy(
  documentOf: (targetId: BrowserTargetId) => string | undefined,
  send: (
    targetId: BrowserTargetId,
    method: string,
    params: unknown,
    frameSession?: string,
  ) => Promise<unknown>,
): BrowserConfig["sendCommand"] {
  return ((
    targetId: BrowserTargetId,
    method: string,
    params: unknown,
    frameSession?: string,
    judged?: JudgedDocument,
  ) => {
    const loaded = documentOf(targetId);
    if (judged && judged.url !== loaded) {
      return Promise.reject(new DocumentChangedError(loaded));
    }
    return frameSession === undefined
      ? send(targetId, method, params)
      : send(targetId, method, params, frameSession);
    // The overloads of sendCommand are one function at runtime.
  }) as BrowserConfig["sendCommand"];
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
