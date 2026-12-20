import { parentPort, workerData } from "node:worker_threads";

import {
  describeFeedbackSources,
  type FeedbackSources,
} from "./feedback-description";

// The worker `describeInWorker` starts. `workerData` is what main gathered,
// typed there. A failure is left unhandled, which ends the worker with it.
// Outside a worker (a test of the module that starts it, where `?nodeWorker`
// imports it plainly) it does nothing.
if (parentPort) {
  const port = parentPort;
  void describeFeedbackSources(workerData as FeedbackSources).then(
    (description) => {
      port.postMessage(description);
    },
  );
}
