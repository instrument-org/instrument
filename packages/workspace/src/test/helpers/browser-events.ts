import { DocumentChangedError } from "../../lib/document-changed-error";
import { createEventStream } from "../../lib/event-stream";
import {
  type BrowserConfig,
  type BrowserEvent,
  type BrowserTargetId,
  type JudgedDocument,
} from "../../types";

/**
 * `BrowserConfig.attach` over a test's own listeners, as `eventsOf` is, each
 * event with the document `documentOf` answers.
 */
export function attachOf(
  subscribe: Parameters<typeof eventsOf>[0],
  documentOf: (targetId: BrowserTargetId) => string | undefined,
): BrowserConfig["attach"] {
  const events = eventsOf(subscribe, documentOf);
  return (targetId, _attachment, signal) => events(targetId, signal);
}

/**
 * `BrowserConfig.events` over a test's own listeners: `subscribe` is called
 * as the stream is asked for, and what stops it when the stream's signal
 * aborts. `documentOf` answers the document each event came in (`attachOf`).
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
 * (`DocumentChangedError`). `send` is called with neither the document nor
 * the attachment a command named.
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
