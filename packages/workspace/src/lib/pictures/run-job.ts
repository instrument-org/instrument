import { type Worker, type WorkerOptions } from "node:worker_threads";

import {
  buffersOf,
  doPictureJob,
  type PictureJobKind,
  type PictureJobs,
} from "./jobs";
import { report } from "../reporter";
import { type PictureJobAnswer, type PictureJobMessage } from "./worker";

/**
 * Starts the picture worker (`worker.ts`). The host supplies it because only
 * the host knows where the worker's code is: Studio's build emits it as its
 * own chunk.
 */
export type PictureWorkerFactory = (options: WorkerOptions) => Worker;

let factory: PictureWorkerFactory | undefined;
let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<
  number,
  { reject: (error: Error) => void; resolve: (output: unknown) => void }
>();

/** Does picture jobs in a worker from now on. */
export function setPictureWorkerFactory(
  next: PictureWorkerFactory | undefined,
): void {
  factory = next;
}

/** The worker, started on first use and again after it ends. */
function pictureWorker(start: PictureWorkerFactory): Worker {
  if (worker) {
    return worker;
  }
  const started = start({ name: "pictures" });
  // Idle, it keeps the process alive no more than nothing would; a job holds
  // it, as one on this thread would.
  started.unref();
  started.on("message", (answer: PictureJobAnswer) => {
    const job = waiting.get(answer.id);
    waiting.delete(answer.id);
    if (waiting.size === 0) {
      started.unref();
    }
    if ("error" in answer) {
      job?.reject(answer.error);
    } else {
      job?.resolve(answer.output);
    }
  });
  const endAll = (why: string, cause?: Error) => {
    // One that threw ends twice, its error and then its exit, by when the
    // jobs waiting may be another worker's.
    if (worker !== started) {
      return;
    }
    worker = undefined;
    for (const [id, job] of waiting) {
      waiting.delete(id);
      job.reject(new Error(why, { cause }));
    }
  };
  started.on("error", (error: Error) => {
    if (waiting.size === 0) {
      // No job is there to fail with it.
      report(error, { handled: false, mechanism: "worker" });
    }
    endAll(`The picture worker stopped: ${error.message}`, error);
  });
  started.on("exit", () => {
    endAll("The picture worker stopped");
  });
  worker = started;
  return started;
}

/**
 * Does a job on pictures (`PictureJobs`): in the picture worker once the
 * host has set its factory, off the thread that asks, and here otherwise
 * (tests, scripts, evals). `handOver` names input bytes the caller is done
 * with, which go to the worker without a copy and are unusable here after.
 */
export function runPictureJob<K extends PictureJobKind>(
  kind: K,
  input: PictureJobs[K]["input"],
  { handOver = [] }: { handOver?: readonly Uint8Array[] } = {},
): Promise<PictureJobs[K]["output"]> {
  if (!factory) {
    return doPictureJob(kind, input);
  }
  const thread = pictureWorker(factory);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    // First, so a job that can't be posted leaves nothing waiting on it.
    thread.postMessage(
      { id, input, kind } satisfies PictureJobMessage<K>,
      buffersOf(handOver),
    );
    waiting.set(id, {
      reject,
      // The worker answers each job with its own kind's output (`doPictureJob`).
      resolve: resolve as (output: unknown) => void,
    });
    thread.ref();
  });
}
