import { FiltersEngine } from "@ghostery/adblocker";
import { parentPort, workerData } from "node:worker_threads";

/** What `buildEngine` hands the worker: the lists' text and the engine's resources. */
export interface EngineSources {
  lists: string;
  resources: string;
}

// The worker `buildEngine` starts, which parses the lists into an engine and
// answers it serialized, for main to read back in a few milliseconds.
// Parsing takes seconds of CPU on a slow computer, which on main would hold
// up every window's loading and every call it answers. Imports nothing of
// the app's, so a test starts it as it is. Outside a worker (a test of the
// module that starts it, where `?nodeWorker` imports it plainly) it does
// nothing.
if (parentPort) {
  const { lists, resources } = workerData as EngineSources;
  const engine = FiltersEngine.parse(lists);
  engine.updateResources(resources, `${resources.length}`);
  parentPort.postMessage(engine.serialize());
}
