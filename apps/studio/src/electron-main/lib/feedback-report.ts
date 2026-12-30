import {
  type ExceptionEvent,
  ExceptionEventSchema,
} from "@instrument-org/shared/exceptions";
import { type Worker, type WorkerOptions } from "node:worker_threads";

import { type FeedbackDescription } from "@/shared/problem-reports";

import { type FeedbackSources } from "./feedback-description";
import { type ReportRedactor } from "./report-redaction";

// What main uses of a feedback report beside the worker that describes it
// (`feedback-description.ts`), which loads the parser of the agent's
// commands and so stays out of main.

/**
 * `describeFeedbackSources` in the worker `start` makes, which ends once it
 * answers. Rejects when the worker fails or ends without an answer.
 */
export function describeInWorker(
  start: (options: WorkerOptions) => Worker,
  sources: FeedbackSources,
): Promise<FeedbackDescription> {
  return new Promise((resolve, reject) => {
    const worker = start({ name: "feedback-description", workerData: sources });
    worker.once("message", (description: FeedbackDescription) => {
      resolve(description);
      void worker.terminate();
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      reject(
        new Error(
          `The feedback worker ended with ${code.toString()} before answering`,
        ),
      );
    });
  });
}

/** Where the app's log goes in a feedback report. */
export const FEEDBACK_LOG_PATH = "diagnostics/app.log";

export function redactEvent(
  redactor: ReportRedactor,
  event: ExceptionEvent,
): ExceptionEvent {
  return ExceptionEventSchema.parse(redactor.deepLog(event));
}

export function jsonBytes(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}
