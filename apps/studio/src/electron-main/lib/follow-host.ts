import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";

import { createScopedLogger } from "./electron-logger";
import { isWorkspaceNotStarted, whenHostReady } from "./workspace-host-client";
import { onHostEnd } from "./workspace-host-runs";

const log = createScopedLogger("followHost");

/** How long the first try to follow a stream again waits after it failed or ended in a run still up. */
const FOLLOW_AGAIN_FIRST_MS = 1000;
/** The longest a try to follow a stream again waits, each wait twice the one before. */
const FOLLOW_AGAIN_MOST_MS = 30_000;

/** Settles with `promise`, or with nothing once `signal` aborts first. */
function untilAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> {
  if (signal.aborted) {
    return Promise.resolve(undefined);
  }
  return new Promise<T | undefined>((resolve, reject) => {
    const onAbort = () => {
      resolve(undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise
      .finally(() => {
        signal.removeEventListener("abort", onAbort);
      })
      .then(resolve, reject);
  });
}

/**
 * Waits `ms` in run `run`: true once they have passed, false as soon as
 * `signal` aborts or the run ends.
 */
function waitInRun(
  ms: number,
  { run, signal }: { run: number; signal: AbortSignal },
): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (passed: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      stopEnds();
      resolve(passed);
    };
    const onAbort = () => {
      settle(false);
    };
    const timer = setTimeout(() => {
      settle(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
    const stopEnds = onHostEnd((end) => {
      if (end.run === run) {
        settle(false);
      }
    });
  });
}

/**
 * Follows a stream the running workspace opens (`open`), from once it has
 * started, handing `each` its items in turn. In the workspace's host
 * process a stream ends with the run that opened it, and is opened again on
 * the next run's own client as soon as that run starts (`whenHostReady`). A
 * stream that fails or ends in a run still up is opened again after a wait
 * that doubles each time, from `FOLLOW_AGAIN_FIRST_MS` up to
 * `FOLLOW_AGAIN_MOST_MS`, and back to the first once an item arrives or
 * another run starts. The run's end ends the wait.
 *
 * `opened` hears each stream open, before its first item, for a read that
 * catches up on what moved while none was open; `lost` hears each one end
 * or fail, for what it said that may no longer hold. `each` hears with an
 * item whether the run has ended that said it, whose last items may still
 * come after its end is told (`onHostEnd`): how things stood in it no
 * longer holds. Following stops once `signal` aborts.
 */
export function followHost<T>(
  open: (host: HostClient, signal: AbortSignal) => Promise<AsyncIterable<T>>,
  {
    each,
    lost,
    opened,
    signal = new AbortController().signal,
    what,
  }: {
    each: (item: T, from: { isRunOver: boolean }) => Promise<void> | void;
    lost?: () => void;
    opened?: (host: HostClient) => void;
    signal?: AbortSignal;
    /** What the stream is, for the log. */
    what: string;
  },
): void {
  void (async () => {
    let pause = FOLLOW_AGAIN_FIRST_MS;
    /** The run the last stream ended on. */
    let endedOn: number | undefined;
    while (!signal.aborted) {
      const ready = await untilAborted(whenHostReady(), signal);
      if (!ready) {
        return;
      }
      const { client: host, run } = ready;
      if (run === endedOn) {
        if (!(await waitInRun(pause, { run, signal }))) {
          continue;
        }
        pause = Math.min(pause * 2, FOLLOW_AGAIN_MOST_MS);
      } else {
        pause = FOLLOW_AGAIN_FIRST_MS;
      }
      let isRunOver = false;
      const stopEnds = onHostEnd((end) => {
        isRunOver ||= end.run === run;
      });
      try {
        const items = await open(host, signal);
        opened?.(host);
        for await (const item of items) {
          await each(item, { isRunOver });
          pause = FOLLOW_AGAIN_FIRST_MS;
        }
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the stream is awaited
        if (!signal.aborted) {
          log.warn(`The stream of ${what} ended; following it again`);
        }
      } catch (error) {
        // One that ended with its run is followed on the next, said by the
        // supervisor's own log.
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the stream is awaited
        if (!signal.aborted && !isWorkspaceNotStarted(error)) {
          log.error(`Lost the stream of ${what}; following it again`, error);
        }
      } finally {
        stopEnds();
      }
      endedOn = run;
      lost?.();
    }
  })();
}

/**
 * A change source for `liveRead` over a stream the running workspace opens
 * (`followHost`): it fires once for each of the stream's items, and once
 * as each stream after the first opens, since what was read while none was
 * open (between two runs of the host process) may have moved. Settles once
 * the first stream is open, so a read after it misses nothing; ends once
 * `signal` aborts.
 */
export async function hostChanges<T>({
  open,
  signal,
  what,
}: {
  open: (host: HostClient, signal: AbortSignal) => Promise<AsyncIterable<T>>;
  signal: AbortSignal;
  what: string;
}): Promise<AsyncIterable<void>> {
  let fired = false;
  let wake: (() => void) | undefined;
  const fire = () => {
    fired = true;
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  let opens = 0;
  let markOpen: () => void = () => undefined;
  const firstOpen = new Promise<void>((resolve) => {
    markOpen = resolve;
  });
  signal.addEventListener("abort", () => wake?.(), { once: true });
  followHost(open, {
    each: fire,
    opened: () => {
      opens += 1;
      if (opens === 1) {
        markOpen();
      } else {
        fire();
      }
    },
    signal,
    what,
  });
  await untilAborted(firstOpen, signal);
  return (async function* () {
    while (!signal.aborted) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by fire() while the loop waits
      if (!fired) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        continue;
      }
      fired = false;
      yield;
    }
  })();
}
