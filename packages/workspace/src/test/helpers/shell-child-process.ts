import { EventEmitter } from "node:events";

import { type FromWorker } from "../../lib/bash-worker/protocol";

/**
 * The entry of the agent's shell (`bash-worker/entry.ts`) in a plain Node
 * process of its own, for a test that runs the host in one: the
 * `process.parentPort` Electron gives a utility process, over the process's
 * own channel. Its argument is the app's program path, as in the app.
 */
const port = Object.assign(new EventEmitter(), {
  postMessage: (message: FromWorker) => {
    process.send?.(message);
  },
});
Object.assign(process, { parentPort: port });
// Held until the entry listens.
const early: unknown[] = [];
let isListening = false;
process.on("message", (data: unknown) => {
  if (isListening) {
    port.emit("message", { data });
  } else {
    early.push(data);
  }
});
// The test's process is gone.
process.once("disconnect", () => {
  process.exit(0);
});

await import("../../lib/bash-worker/entry");
isListening = true;
for (const data of early.splice(0)) {
  port.emit("message", { data });
}
