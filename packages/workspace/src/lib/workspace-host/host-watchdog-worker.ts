import { runStackSampler } from "@instrument-org/shared/thread-stacks";
import { parentPort, workerData } from "node:worker_threads";

import { type HostWatchdogData, runHostWatchdog } from "./host-thread-watch";

// The worker `startHostWatchdog` starts. `workerData` is what that call
// built, typed there.
const data = workerData as HostWatchdogData;
runHostWatchdog(data);
runStackSampler(data, (message) => {
  parentPort?.postMessage(message);
});
