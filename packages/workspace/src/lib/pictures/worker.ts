import { parentPort } from "node:worker_threads";

// With their extensions, since a test runs this file in Node from source.
import {
  buffersOf,
  doPictureJob,
  type PictureJobKind,
  type PictureJobs,
} from "./jobs.ts";

/** A job sent to the picture worker (`runPictureJob`). */
export interface PictureJobMessage<K extends PictureJobKind = PictureJobKind> {
  id: number;
  input: PictureJobs[K]["input"];
  kind: K;
}

/** What the picture worker answers a job: its output, or why there is none. */
export type PictureJobAnswer =
  | { error: Error; id: number }
  | { id: number; output: unknown };

// The worker `runPictureJob` starts and keeps: it decodes, joins, masks and
// encodes pictures and rasterizes PDFs one job after another, work that
// takes tens to hundreds of milliseconds a picture and would otherwise hold
// the thread that asked. Each answer hands its bytes over rather than
// copying them. Outside a worker (a module importing it plainly) it does
// nothing.
const port = parentPort;
if (port) {
  port.on("message", (message: PictureJobMessage) => {
    void doPictureJob(message.kind, message.input).then(
      (output) => {
        port.postMessage(
          { id: message.id, output } satisfies PictureJobAnswer,
          buffersOf(output),
        );
      },
      (error: unknown) => {
        port.postMessage({
          error: error instanceof Error ? error : new Error(String(error)),
          id: message.id,
        } satisfies PictureJobAnswer);
      },
    );
  });
}
