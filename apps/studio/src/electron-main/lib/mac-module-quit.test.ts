import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

// The module the app loads, where it has been built.
const MODULE = path.join(
  import.meta.dirname,
  "../../../native/mac-helper/.build/bridge/instrument-mac.node",
);

// Each worker is a Node environment that ends with its questions to macOS
// still out, as the app's own does on a quit. The module is loaded by the
// main thread too, so that a worker's end doesn't unload it. Run in a process
// of its own, since what this guards against ends the process.
const QUIT_MID_ANSWER = `
const { Worker } = require("node:worker_threads");
const file = process.argv[1];
require(file);
const ask = \`
  const { parentPort, workerData } = require("node:worker_threads");
  const native = require(workerData);
  for (let i = 0; i < 40; i++) void native.appLastOpened("com.apple.Safari");
  parentPort.postMessage("asked");
\`;
(async () => {
  for (let i = 0; i < 20; i++) {
    const worker = new Worker(ask, { eval: true, workerData: file });
    await new Promise((resolve) => worker.once("message", resolve));
    await worker.terminate();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  console.log("still running");
})();
`;

describe.runIf(process.platform === "darwin" && existsSync(MODULE))(
  "the Mac module as its environment ends",
  () => {
    it("drops the answers still out rather than aborting the process", async () => {
      const { stdout } = await promisify(execFile)(process.execPath, [
        "-e",
        QUIT_MID_ANSWER,
        MODULE,
      ]);
      expect(stdout).toBe("still running\n");
    });
  },
);
