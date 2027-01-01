import {
  SPEECH_SAMPLE_RATE,
  type SpeechPiece,
} from "@instrument-org/shared/speech";
import ms from "ms";
import { Worker } from "node:worker_threads";

import { speechWasmPath } from "./files";
import {
  type SpeechRequest,
  type SpeechWorkerAnswer,
  type SpeechWorkerData,
  type SpeechWorkerJob,
} from "./worker";

export { type SpeechRequest } from "./worker";

/** How long the model stays loaded with nothing to say: about 500 MB. */
const QUIET_MS = ms("1 minute");
/** The longest wait for the next 80 ms of speech, the model's load included. */
const STALLED_MS = ms("30 seconds");

export const DEFAULT_SPEECH_TEMPERATURE = 0.3;
export const DEFAULT_SPEECH_SEED = 1;

export type SpeechEngine = {
  /** Ends the worker, and any speech being made. */
  close: () => void;
  /**
   * The speech for one stretch of text, in 16-bit mono samples as they are
   * made. One request is made at a time, in the order they were asked for;
   * leaving the loop early, or aborting, stops the one being made.
   */
  speak: (
    request: SpeechRequest,
    signal?: AbortSignal,
  ) => AsyncGenerator<Int16Array<ArrayBuffer>, void>;
};

/**
 * Makes speech from text on this computer's processor, in a worker of its
 * own that is started by the first request and ended once nothing has been
 * asked of it for `quietMs`.
 */
export function createSpeechEngine({
  modelDir,
  quietMs = QUIET_MS,
  stalledMs = STALLED_MS,
  workerPath,
}: {
  /** Where the model and voices are (`speechModelDir`), by the time it is asked to speak. */
  modelDir: string;
  quietMs?: number;
  stalledMs?: number;
  /** The worker as Studio's build emits it; run from source where there is none. */
  workerPath: string | undefined;
}): SpeechEngine {
  let worker: undefined | Worker;
  let quiet: NodeJS.Timeout | undefined;
  let asked = 0;
  let before: Promise<void> = Promise.resolve();

  const end = () => {
    clearTimeout(quiet);
    const ending = worker;
    worker = undefined;
    void ending?.terminate();
  };
  const running = () => {
    clearTimeout(quiet);
    if (!worker) {
      const started = new Worker(
        workerPath ?? new URL("worker.ts", import.meta.url),
        {
          name: "speech",
          // The engine logs each load to the console.
          stdout: true,
          workerData: {
            modelDir,
            wasmPath: speechWasmPath(),
          } satisfies SpeechWorkerData,
        },
      );
      started.stdout.resume();
      // One that fails between requests has nobody to tell; the next request
      // starts another.
      started.on("error", () => {});
      started.on("exit", () => {
        if (worker === started) {
          worker = undefined;
        }
      });
      worker = started;
    }
    return worker;
  };

  async function* speak(request: SpeechRequest, signal?: AbortSignal) {
    let endTurn = () => {};
    const previous = before;
    before = new Promise((resolve) => {
      endTurn = resolve;
    });
    try {
      await previous;
      signal?.throwIfAborted();
      yield* answers(running(), ++asked, request, signal);
    } finally {
      clearTimeout(quiet);
      quiet = setTimeout(end, quietMs);
      quiet.unref();
      endTurn();
    }
  }

  async function* answers(
    from: Worker,
    id: number,
    request: SpeechRequest,
    signal: AbortSignal | undefined,
  ) {
    const waiting: SpeechWorkerAnswer[] = [];
    let wake = () => {};
    let failure: Error | undefined;
    const fail = (error: Error) => {
      failure ??= error;
      wake();
    };
    const onMessage = (answer: SpeechWorkerAnswer) => {
      if (answer.id === id) {
        waiting.push(answer);
        wake();
      }
    };
    const onError = (error: unknown) => {
      fail(error instanceof Error ? error : new Error(String(error)));
    };
    const onExit = () => {
      fail(new Error("The speech engine ended before it was done"));
    };
    const onAbort = () => {
      const reason: unknown = signal?.reason;
      fail(reason instanceof Error ? reason : new Error("Canceled"));
    };
    from.on("message", onMessage);
    from.on("error", onError);
    from.on("exit", onExit);
    signal?.addEventListener("abort", onAbort, { once: true });
    let settled = false;
    try {
      from.postMessage({ id, request } satisfies SpeechWorkerJob);
      for (;;) {
        const answer = waiting.shift();
        if (failure) {
          throw failure;
        }
        if (!answer) {
          const next = new Promise<void>((resolve) => {
            wake = resolve;
          });
          const stalled = setTimeout(() => {
            // It is past hearing a stop, so the worker goes with it.
            settled = true;
            fail(new Error("The speech engine stopped answering"));
            if (worker === from) {
              end();
            }
          }, stalledMs);
          await next;
          clearTimeout(stalled);
          continue;
        }
        if ("samples" in answer) {
          yield answer.samples;
          continue;
        }
        settled = true;
        if ("failed" in answer) {
          throw new Error(answer.failed);
        }
        return;
      }
    } finally {
      from.off("message", onMessage);
      from.off("error", onError);
      from.off("exit", onExit);
      signal?.removeEventListener("abort", onAbort);
      if (!settled) {
        from.postMessage({ stop: id } satisfies SpeechWorkerJob);
      }
    }
  }

  return { close: end, speak };
}

/** Below this, a sample is the quiet around the words. */
const QUIET = 300;

/**
 * One piece's speech as it is made, ending in the pause it asks for: the
 * model closes each stretch with about 0.7 s of quiet of its own, which is
 * held back until more words follow it, and dropped at the end.
 */
export async function* speakPiece(
  engine: SpeechEngine,
  { pause, text }: SpeechPiece,
  how: Omit<SpeechRequest, "text">,
  signal?: AbortSignal,
): AsyncGenerator<Int16Array<ArrayBuffer>, void> {
  let held: Int16Array<ArrayBuffer>[] = [];
  for await (const samples of engine.speak({ ...how, text }, signal)) {
    held.push(samples);
    if (samples.some((sample) => Math.abs(sample) > QUIET)) {
      yield* held;
      held = [];
    }
  }
  yield new Int16Array(Math.round(pause * SPEECH_SAMPLE_RATE));
}
