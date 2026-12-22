import { noop } from "radashi";

import { type BrowserConfig, type BrowserTargetId } from "../types";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * Hears what a guest tells (`BrowserConfig.events`) until the answer is
 * called: each event of its debugger as `onEvent`, where given after
 * `onDocument` with the document of its main frame as main had it then, its
 * page setting its title as `onTitle` where given, and `onDetach` once its
 * debugger lets go of it, at once for a target with no guest. Nothing is
 * heard after the answer is called. What `events` throws as it is called is
 * thrown here.
 */
export function watchBrowserEvents(
  browser: Pick<BrowserConfig, "events">,
  targetId: BrowserTargetId,
  {
    onDetach,
    onDocument,
    onEvent,
    onTitle,
  }: {
    onDetach?: () => void;
    onDocument?: (url: string | undefined) => void;
    onEvent?: (method: string, params: unknown, frameSession?: string) => void;
    onTitle?: () => void;
  },
): () => void {
  const stopped = new AbortController();
  const { signal } = stopped;
  const events = browser.events(targetId, signal, {
    documents: onDocument !== undefined,
    titles: onTitle !== undefined,
  });
  const hear = async () => {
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
