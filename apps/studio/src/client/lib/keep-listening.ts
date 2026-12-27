import { captureException } from "@/client/lib/capture-exception";
import { WorkspaceStoppedError } from "@/client/rpc/host-link";
import { sleep } from "radashi";

// Before a stream that dropped is opened again, so one that fails at once
// doesn't spin.
const RECONNECT_DELAY_MS = 500;

/**
 * Hands on each thing an event stream sends, one at a time, until `signal`
 * stops it. A stream that fails or ends is opened again, and a thing that
 * could not be handled costs only itself: both are reported and the
 * listening goes on. A stream of the workspace's that fails because no run
 * of its host process follows (`WorkspaceStoppedError`) is opened again
 * only once a fresh host's port arrives: until then it would fail the same
 * way.
 */
export async function keepListening<T>({
  onEach,
  signal,
  start,
}: {
  onEach: (sent: T) => Promise<void> | void;
  signal: AbortSignal;
  start: (signal: AbortSignal) => Promise<AsyncIterable<T>>;
}) {
  while (!signal.aborted) {
    try {
      for await (const sent of await start(signal)) {
        try {
          await onEach(sent);
        } catch (error) {
          captureException(error);
        }
      }
    } catch (error) {
      if (error instanceof WorkspaceStoppedError) {
        await untilAborted(error.portArrives, signal);
        continue;
      }
      // An aborted stream throws as it goes.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the stream is awaited
      if (!signal.aborted) {
        captureException(error);
      }
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the stream is awaited
    if (!signal.aborted) {
      await sleep(RECONNECT_DELAY_MS);
    }
  }
}

/** Settles once `promise` does or `signal` aborts, whichever is first. */
export function untilAborted(promise: Promise<void>, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const settle = () => {
      signal.removeEventListener("abort", settle);
      resolve();
    };
    signal.addEventListener("abort", settle, { once: true });
    void promise.then(settle);
  });
}
