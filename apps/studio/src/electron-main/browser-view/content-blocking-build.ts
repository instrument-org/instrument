import { createHash } from "node:crypto";
import { type Worker, type WorkerOptions } from "node:worker_threads";

import type { EngineSources } from "./content-blocking-worker";

/** `bytes` as text, or an error where they are not the ones `sha256` names. */
export function textOf(bytes: Uint8Array, sha256: string): string {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256) {
    throw new Error(`Expected SHA-256 ${sha256}, got ${actual}`);
  }
  return new TextDecoder().decode(bytes);
}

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
