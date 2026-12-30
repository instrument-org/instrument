import { noop } from "radashi";

import {
  type BrowserConfig,
  type BrowserEvent,
  type BrowserTargetId,
} from "../types";
import { report } from "./reporter";

interface GuestListener {
  /** Its debugger let go of the guest, at once for a target with none. */
  onDetach?: () => void;
  onEvent?: (method: string, params: unknown, frameSession?: string) => void;
}

/**
 * Hears what a guest tells (`BrowserConfig.events`) until the answer is
 * called, after which nothing is heard. What `events` throws as it is called
 * is thrown here.
 */
export function watchBrowserEvents(
  browser: Pick<BrowserConfig, "events">,
  targetId: BrowserTargetId,
  listener: GuestListener,
): () => void {
  return hear((signal) => browser.events(targetId, signal), listener);
}

/**
 * Puts an agent at a guest as `attachment` (`BrowserConfig.attach`) until the
 * answer is called, hearing what the guest tells as `watchBrowserEvents` does: before
 * each event, `onDocument` with the document of its main frame as main had it
 * then, and `onTitle` as its page sets its title.
 */
export function attachToGuest(
  browser: Pick<BrowserConfig, "attach">,
  targetId: BrowserTargetId,
  attachment: string,
  listener: GuestListener & {
    onDocument: (url: string | undefined) => void;
    onTitle: () => void;
  },
): () => void {
  return hear(
    (signal) => browser.attach(targetId, attachment, signal),
    listener,
  );
}

function hear(
  open: (signal: AbortSignal) => Promise<AsyncIterable<BrowserEvent>>,
  {
    onDetach,
    onDocument,
    onEvent,
    onTitle,
  }: GuestListener & {
    onDocument?: (url: string | undefined) => void;
    onTitle?: () => void;
  },
): () => void {
  const stopped = new AbortController();
  const { signal } = stopped;
  const events = open(signal);
  const listen = async () => {
    for await (const event of await events) {
      if (signal.aborted) {
        return;
      }
      if (event.type === "detached") {
        onDetach?.();
        return;
      }
      if (event.type === "title") {
        onTitle?.();
      } else {
        if (event.document) {
          onDocument?.(event.document.url);
        }
        onEvent?.(event.method, event.params, event.frameSession);
      }
    }
  };
  listen().catch((error: unknown) => {
    report(error);
  });
  return () => {
    stopped.abort();
  };
}

/**
 * Calls `listener` once the target's guest is destroyed
 * (`BrowserConfig.whenTargetDestroyed`) unless the answer is called first,
 * and before this answers for a target with none.
 */
export function onTargetDestroyed(
  browser: Pick<BrowserConfig, "getTargetMeta" | "whenTargetDestroyed">,
  targetId: BrowserTargetId,
  listener: () => void,
): () => void {
  if (browser.getTargetMeta(targetId) === null) {
    listener();
    return noop;
  }
  const stopped = new AbortController();
  browser.whenTargetDestroyed(targetId, stopped.signal).then(
    () => {
      if (!stopped.signal.aborted) {
        listener();
      }
    },
    (error: unknown) => {
      report(error);
    },
  );
  return () => {
    stopped.abort();
  };
}
