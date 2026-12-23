import {
  runStackSampler,
  type StackTaken,
} from "@instrument-org/shared/thread-stacks";
import { parentPort, workerData } from "node:worker_threads";

import {
  type FreezeRecovered,
  type FreezeWatchdogData,
  runFreezeWatchdog,
} from "./main-thread-freezes";

// The worker `startFreezeWatchdog` starts. `workerData` is what that call
// built, typed there.
const data = workerData as FreezeWatchdogData;
const post = (message: FreezeRecovered | StackTaken) => {
  parentPort?.postMessage(message);
};
runFreezeWatchdog(data, post, runStackSampler(data, post).describe);
