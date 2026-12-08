import { type Worker, type WorkerOptions } from "node:worker_threads";

import type { EngineSources } from "./content-blocking-worker";

/**
 * The blocking engine built from the lists' text, serialized, by the worker
 * `start` makes (`content-blocking-worker.ts`), which ends once it answers.
 * Rejects when the worker fails or ends without an answer.
 */
export function buildEngine(
  start: (options: WorkerOptions) => Worker,
  sources: EngineSources,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = start({ name: "content-blocking", workerData: sources });
    worker.once("message", (bytes: unknown) => {
      if (bytes instanceof Uint8Array) {
        resolve(bytes);
      } else {
        reject(new Error("The block-list worker answered something else"));
      }
      void worker.terminate();
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      reject(
        new Error(
          `The block-list worker ended with ${code.toString()} before answering`,
        ),
      );
    });
  });
}
