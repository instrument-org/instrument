import { createRequire } from "node:module";
import os from "node:os";
import { Worker } from "node:worker_threads";

import { getWorkspaceConfig } from "../workspace-config";
import { type DocumentText } from "./extract";
import { type DocumentWorkerData, type DocumentWorkerJob } from "./worker";

/** Longest one file may take: some way past a workbook of a million rows. */
const FILE_TIMEOUT_MS = 30_000;
/** Memory for one worker, so a file cannot use up what the app has. */
const WORKER_MEMORY_MB = 1024;
/** Past four, reading more at once stops being faster and takes more memory. */
const MAX_WORKERS = 4;

export type ReadDocument = DocumentText | { state: "too-slow" };

function startWorker(): Worker {
  const built = getWorkspaceConfig().documentReader;
  const worker = new Worker(
    built?.workerPath ?? new URL("worker.ts", import.meta.url),
    {
      name: "document-text",
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
      workerData: {
        wasmPath:
          built?.wasmPath ??
          createRequire(import.meta.url).resolve(
            "@embedpdf/pdfium/pdfium.wasm",
          ),
      } satisfies DocumentWorkerData,
    },
  );
  // One between files, or after the file it failed on, has nowhere to go.
  worker.on("error", () => {});
  return worker;
}

/**
 * Reads `count` documents, several at once, and hands each to `take` as it
 * is done. `bytesOf` gives a file's bytes, or nothing to pass it over. A file
 * that takes too long or ends its worker costs itself alone.
 */
export async function readDocuments({
  bytesOf,
  count,
  signal,
  take,
}: {
  bytesOf: (at: number) => Promise<DocumentWorkerJob | undefined>;
  count: number;
  signal: AbortSignal | undefined;
  take: (at: number, read: ReadDocument) => void;
}): Promise<void> {
  let next = 0;
  const lane = async () => {
    let worker: undefined | Worker;
    try {
      while (next < count) {
        signal?.throwIfAborted();
        const at = next++;
        const job = await bytesOf(at);
        if (!job) {
          continue;
        }
        worker ??= startWorker();
        const read = await oneAnswer(worker, job, signal);
        if (read === "ended" || read === "too-slow") {
          await worker.terminate();
          worker = undefined;
        }
        take(
          at,
          read === "ended"
            ? { state: "unreadable" }
            : read === "too-slow"
              ? { state: read }
              : read,
        );
      }
    } finally {
      await worker?.terminate();
    }
  };
  // Half the processors, so the window and the person's own work keep theirs.
  const lanes = Math.min(
    count,
    MAX_WORKERS,
    Math.max(1, Math.floor(os.availableParallelism() / 2)),
  );
  await Promise.all(Array.from({ length: lanes }, lane));
}

function oneAnswer(
  worker: Worker,
  job: DocumentWorkerJob,
  signal: AbortSignal | undefined,
): Promise<"ended" | "too-slow" | DocumentText> {
  return new Promise((resolve, reject) => {
    const settle = (act: () => void) => {
      clearTimeout(timer);
      worker.off("message", onAnswer);
      worker.off("error", onEnd);
      worker.off("exit", onEnd);
      signal?.removeEventListener("abort", onAbort);
      act();
    };
    const onAbort = () => {
      settle(() => {
        reject(
          signal?.reason instanceof Error
            ? signal.reason
            : new Error("Reading was canceled"),
        );
      });
    };
    const timer = setTimeout(() => {
      settle(() => {
        resolve("too-slow");
      });
    }, FILE_TIMEOUT_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    const onEnd = () => {
      settle(() => {
        resolve("ended");
      });
    };
    const onAnswer = (answer: DocumentText) => {
      settle(() => {
        resolve(answer);
      });
    };
    worker.on("message", onAnswer);
    worker.on("error", onEnd);
    worker.on("exit", onEnd);
    worker.postMessage(job);
  });
}
