import { parentPort, workerData } from "node:worker_threads";

// With its extension, since a test runs this file in Node from source.
import {
  type PdfAnswer,
  type PdfJob,
  type PdfProgress,
  runPdfJob,
} from "./pdfium.ts";

export interface PdfWorkerData {
  job: PdfJob;
  wasmPath: string;
}

export type PdfWorkerMessage =
  | { answer: PdfAnswer; kind: "answer" }
  | { error: Error; kind: "error" }
  | { kind: "progress"; progress: PdfProgress };

// Does one job with one PDF, saying each page as it is done. A page can take
// seconds to draw, or never finish, which would hold every chat if it ran on
// the host's own thread. Outside a worker (a module importing it plainly) it does nothing.
if (parentPort) {
  const port = parentPort;
  const post = (message: PdfWorkerMessage) => {
    port.postMessage(message);
  };
  const { job, wasmPath } = workerData as PdfWorkerData;
  void runPdfJob(job, wasmPath, (progress) => {
    post({ kind: "progress", progress });
  }).then(
    (answer) => {
      post({ answer, kind: "answer" });
    },
    (error: unknown) => {
      post({
        error: error instanceof Error ? error : new Error(String(error)),
        kind: "error",
      });
    },
  );
}
