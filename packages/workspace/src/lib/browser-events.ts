import { noop } from "radashi";

import { type BrowserConfig, type BrowserTargetId } from "../types";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * Hears what a guest tells (`BrowserConfig.events`) until the answer is
 * called: each event of its debugger as `onEvent`, its page setting its
 * title as `onTitle` where given, and `onDetach` once its debugger lets go
 * of it, at once for a target with no guest. Nothing is heard after the
 * answer is called.
 */
export function watchBrowserEvents(
  browser: Pick<BrowserConfig, "events">,
  targetId: BrowserTargetId,
  {
    onDetach,
    onEvent,
    onTitle,
  }: {
    onDetach?: () => void;
    onEvent?: (method: string, params: unknown, frameSession?: string) => void;
    onTitle?: () => void;
  },
): () => void {
  const stopped = new AbortController();
  const { signal } = stopped;
  const hear = async () => {
    const events = await browser.events(
      targetId,
      signal,
      onTitle === undefined ? undefined : { titles: true },
    );
    for await (const event of events) {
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
        onEvent?.(event.method, event.params, event.frameSession);
      }
    }
  };
  hear().catch((error: unknown) => {
    getWorkspaceConfig().captureException(error);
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
      getWorkspaceConfig().captureException(error);
    },
  );
  return () => {
    stopped.abort();
  };
}
