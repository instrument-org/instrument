// turn end: packages/shared/src/thread-stacks.ts, pnpm-workspace.yaml
// It checks what the engine does with the sampler's question, so an Electron
// upgrade can break it, which `vitest related` cannot trace.
import {
  describeStack,
  type StackAnswer,
} from "@instrument-org/shared/thread-stacks";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";

// The sampler asked under the Electron the app ships, whose Node takes an
// inspector message in the middle of a loop differently from plain Node, where
// the shared package's own test runs. As Node (`ELECTRON_RUN_AS_NODE`), which
// answers as the main process and a utility process do and needs no display.

const require = createRequire(import.meta.url);

// Each case starts Electron, which a busy computer takes its time over.
vi.setConfig({ testTimeout: 30_000 });

/** The Electron executable, found from the package's path.txt as electron's own index.js does, since the test setup mocks `electron`. */
function electronExecutable() {
  const electronDir = path.dirname(require.resolve("electron/package.json"));
  const relative = fs
    .readFileSync(path.join(electronDir, "path.txt"), "utf8")
    .trim();
  return path.join(electronDir, "dist", relative);
}

/**
 * Loops on the main thread until a worker has its stack, or for 5 s where it
 * gets none, and prints the answer and whether the loop was still running.
 */
const LOOP = `
const { Worker } = require("node:worker_threads");
const state = new Int32Array(new SharedArrayBuffer(8));
const [LOOPING, ANSWERED] = [0, 1];
// Node loads its clock at the first use, which the stack would name if the
// loop were the first to ask.
performance.now();
const worker = new Worker(\`
  const { parentPort, workerData } = require("node:worker_threads");
  const { state, url } = workerData;
  import(url).then(({ askThreadForStack }) => {
    parentPort.postMessage("ready");
    Atomics.wait(state, 0, 0);
    askThreadForStack(require("node:inspector"), (answer) => {
      const looping = Atomics.load(state, 0) === 1;
      Atomics.store(state, 1, 1);
      parentPort.postMessage({ answer, looping });
    });
    // The question alone does not keep the worker running.
    setInterval(() => {}, 1_000);
  });
\`, { eval: true, workerData: { state, url: process.argv[1] } });

function loopUntilAnswered() {
  const until = performance.now() + 5_000;
  while (Atomics.load(state, ANSWERED) === 0 && performance.now() < until) {}
}

worker.on("message", (message) => {
  if (message !== "ready") {
    console.log(JSON.stringify(message));
    process.exit(0);
  }
  Atomics.store(state, LOOPING, 1);
  Atomics.notify(state, LOOPING);
  loopUntilAnswered();
  Atomics.store(state, LOOPING, 2);
});
`;

/**
 * Asks an idle thread whose answer queues a promise callback, with the
 * question held until the pause is asked for, so the pause lands in that
 * callback and the answer waits behind it.
 */
const PAUSED_WHILE_ANSWERING = `
const { Worker } = require("node:worker_threads");
Error.prepareStackTrace = (error) => {
  queueMicrotask(() => {});
  return String(error);
};
const worker = new Worker(\`
  const inspector = require("node:inspector");
  const { parentPort, workerData } = require("node:worker_threads");
  let pausedAt;
  class Session extends inspector.Session {
    post(method, ...rest) {
      if (method === "Runtime.evaluate") {
        this.ask = () => super.post(method, ...rest);
        return;
      }
      super.post(method, ...rest);
      if (method === "Debugger.pause") {
        this.once("Debugger.paused", () => {
          pausedAt = "while answering";
        });
        this.ask();
      }
    }
  }
  import(workerData).then(({ askThreadForStack }) => {
    askThreadForStack({ Session }, (answer) => {
      parentPort.postMessage({ answer, pausedAt });
    });
    // The question alone does not keep the worker running.
    setInterval(() => {}, 1_000);
  });
\`, { eval: true, workerData: process.argv[1] });
worker.on("message", (message) => {
  console.log(JSON.stringify(message));
  process.exit(0);
});
`;

/** What `script` prints, run by the app's Electron with the sampler's module as its argument. */
function printedBy(script: string): unknown {
  return JSON.parse(
    execFileSync(
      electronExecutable(),
      [
        "-e",
        script,
        pathToFileURL(require.resolve("@instrument-org/shared/thread-stacks"))
          .href,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        timeout: 20_000,
      },
    ),
  );
}

it("lets go of a thread the pause stopped while it was answering", () => {
  expect(printedBy(PAUSED_WHILE_ANSWERING)).toMatchObject({
    answer: { frames: expect.any(Array) },
    pausedAt: "while answering",
  });
});

it("names the loop that holds the thread while it still runs", () => {
  const { answer, looping } = printedBy(LOOP) as {
    answer: StackAnswer;
    looping: boolean;
  };

  expect(looping).toBe(true);
  // A busy computer can take a moment to interrupt the loop, which the line says.
  expect(describeStack({ beats: 0, ...answer })).toMatch(
    /^stack(?: after \d+ms out of reach)?: .*loopUntilAnswered \(/,
  );
});
