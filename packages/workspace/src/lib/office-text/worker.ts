import { parentPort, workerData } from "node:worker_threads";

// With its extension, since a test runs this file in Node from source.
import {
  type OfficeAnswer,
  type OfficeJob,
  runOfficeJob,
} from "./read-office.ts";

export type OfficeWorkerMessage =
  | { answer: OfficeAnswer; kind: "answer" }
  | { error: string; kind: "error" };

// Reads one Office file. A large workbook takes seconds to go through, which
// would freeze every window if it ran on main. Outside a worker (a module
// importing it plainly) it does nothing.
if (parentPort) {
  let message: OfficeWorkerMessage;
  try {
    message = { answer: runOfficeJob(workerData as OfficeJob), kind: "answer" };
  } catch (error) {
    message = {
      error: error instanceof Error ? error.message : String(error),
      kind: "error",
    };
  }
  parentPort.postMessage(message);
}
