import { parentPort, workerData } from "node:worker_threads";

// With its extension, since a test runs this file in Node from source.
import { documentText, type DocumentText } from "./extract.ts";

export interface DocumentWorkerData {
  wasmPath: string;
}
export interface DocumentWorkerJob {
  bytes: Uint8Array;
  filePath: string;
}

// Reads one document after another, each answered before the next is sent.
// The pool that starts it ends it when a file takes too long. Outside a worker
// (a module importing it plainly) it does nothing.
if (parentPort) {
  const port = parentPort;
  const { wasmPath } = workerData as DocumentWorkerData;
  port.on("message", ({ bytes, filePath }: DocumentWorkerJob) => {
    void documentText(bytes, filePath, wasmPath)
      .catch((): DocumentText => ({ state: "unreadable" }))
      .then((answer) => {
        port.postMessage(answer);
      });
  });
}
