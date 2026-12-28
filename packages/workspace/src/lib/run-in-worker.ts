import {
  type ResourceLimits,
  type Worker,
  type WorkerOptions,
} from "node:worker_threads";

/**
 * Starts a worker. The host supplies it because only the host knows where the
 * worker's code is: Studio's build emits it as its own chunk.
 */
export type WorkerFactory = (options: WorkerOptions) => Worker;

/**
 * The one answer a worker gives, off this thread: rejects, stopping the
 * worker, when it runs past `timeoutMs` or `signal` aborts. `doing` names the
 * work in those errors, as "Converting the page".
 *
 * A worker that says things on the way to its answer has each message handed
 * to `onProgress` first: true takes it as one of those, and the time allowed
 * starts over.
 */
export function runInWorker<Answer>({
  doing,
  onProgress,
  signal,
  start,
  timeoutMs,
  ...options
}: {
  doing: string;
  name: string;
  onProgress?: (message: unknown) => boolean;
  resourceLimits?: ResourceLimits;
  signal: AbortSignal | undefined;
  start: WorkerFactory;
  timeoutMs: number;
  workerData: unknown;
}): Promise<Answer> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = start(options);
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.removeAllListeners();
      // An error after this one has nowhere to go.
      worker.on("error", () => {});
      void worker.terminate();
      settle();
    };
    const onTimeout = () => {
      finish(() => {
        reject(
          new Error(
            `${doing} took longer than ${(timeoutMs / 1000).toString()} s`,
          ),
        );
      });
    };
    let timer = setTimeout(onTimeout, timeoutMs);
    const onAbort = () => {
      finish(() => {
        const reason: unknown = signal?.reason;
        reject(
          reason instanceof Error ? reason : new Error(`${doing} was canceled`),
        );
      });
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.on("message", (answer: Answer) => {
      if (onProgress?.(answer) === true) {
        clearTimeout(timer);
        timer = setTimeout(onTimeout, timeoutMs);
        return;
      }
      finish(() => {
        resolve(answer);
      });
    });
    worker.once("error", (error: unknown) => {
      finish(() => {
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
    worker.once("exit", (code) => {
      finish(() => {
        reject(
          new Error(`${doing} ended with ${code.toString()} before answering`),
        );
      });
    });
  });
}
