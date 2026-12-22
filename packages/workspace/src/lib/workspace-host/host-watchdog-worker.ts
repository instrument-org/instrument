import { workerData } from "node:worker_threads";

import { type HostWatchdogData, runHostWatchdog } from "./host-thread-watch";

// The worker `startHostWatchdog` starts. `workerData` is what that call
// built, typed there.
runHostWatchdog(workerData as HostWatchdogData);
