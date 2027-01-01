import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker, type WorkerOptions } from "node:worker_threads";

import { type ToWorker } from "../../lib/bash-worker/protocol";

const require = createRequire(import.meta.url);

// The ESM half of tsx's API, found through the CJS one beside it, since
// `require.resolve` only sees the `require` condition.
const tsxApi = pathToFileURL(
  path.join(path.dirname(require.resolve("tsx/esm/api")), "index.mjs"),
).href;
const defineGlobals = new URL(
  "../../../scripts/lib/define-globals-apply.ts",
  import.meta.url,
).href;
const bashWorkerEntry = new URL(
  "../../lib/bash-worker/entry.ts",
  import.meta.url,
);

/**
 * The lines that load `entry` from source: tsx registered, then the
 * build-time globals Studio's bundler defines, then the entry.
 */
function loadEntryOf(entry: URL): string[] {
  return [
    `import { register } from ${JSON.stringify(tsxApi)};`,
    "register();",
    `await import(${JSON.stringify(defineGlobals)});`,
    `await import(${JSON.stringify(entry.href)});`,
  ];
}

const loadEntry = loadEntryOf(bashWorkerEntry);

/**
 * Starts the module at `entry` from source as a worker thread, for tests
 * and scripts: tsx compiles it, and the build-time globals Studio's bundler
 * defines are assigned first.
 */
export function createTsxWorker(entry: URL, options: WorkerOptions): Worker {
  return new Worker(
    new URL(
      `data:text/javascript,${encodeURIComponent(loadEntryOf(entry).join("\n"))}`,
    ),
    options,
  );
}

/** Starts the bash worker from source (`createTsxWorker`). */
export function createTsxBashWorker(options: WorkerOptions): Worker {
  return createTsxWorker(bashWorkerEntry, options);
}

/**
 * Starts the bash worker from source in a process of its own, with the
 * `process.parentPort` Electron gives a utility process and `appPath` as its
 * argument. `afterEntry` is code run there once the entry has loaded.
 */
export function createTsxBashProcess({
  afterEntry = "",
  appPath = process.execPath,
}: { afterEntry?: string; appPath?: string } = {}) {
  const bootstrap = [
    'import { EventEmitter } from "node:events";',
    "const port = new EventEmitter();",
    "port.postMessage = (data) => process.send(data);",
    'process.on("message", (data) => port.emit("message", { data }));',
    'process.on("disconnect", () => process.exit(0));',
    "process.parentPort = port;",
    `process.argv = [process.execPath, "bash-worker", ${JSON.stringify(appPath)}];`,
    ...loadEntry,
    afterEntry,
  ].join("\n");
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", bootstrap],
    {
      serialization: "advanced",
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    },
  );
  const events = new EventEmitter();
  child.on("message", (message) => events.emit("message", message));
  child.on("exit", (code) => events.emit("exit", code ?? 1));
  return {
    child,
    on: (event: string, listener: (value: never) => void) =>
      // `as`, since an emitter's listeners take whatever was emitted.
      events.on(event, listener as (value: unknown) => void),
    postMessage: (message: ToWorker) => {
      if (child.connected) {
        // A process that has just exited still counts as connected for a
        // moment, and a send to it fails. Electron's drops the message, as
        // this does; with no callback the failure would be thrown.
        child.send(message, () => undefined);
      }
    },
    ref: () => {
      child.ref();
    },
    terminate: () => child.kill("SIGKILL"),
    unref: () => {
      child.unref();
    },
  };
}
