import ms from "ms";

import { setHtmlToMarkdownWorkerFactory } from "../html-to-markdown/convert";
import createHtmlToMarkdownWorker from "../html-to-markdown/worker?nodeWorker";
import { setOfficeTextWorkerFactory } from "../office-text/office-text";
import createOfficeTextWorker from "../office-text/worker?nodeWorker";
import { setPdfWorker } from "../pdf-pages/pdf-pages";
import createPdfPagesWorker from "../pdf-pages/worker?nodeWorker";
import { pdfiumWasmPath } from "../pictures/pdfium-wasm";
import { setPictureWorkerFactory } from "../pictures/run-job";
import createPictureWorker from "../pictures/worker?nodeWorker";
import { installWatcherWorker } from "../watcher-worker/install";
import { endAtOnce } from "./end-at-once";
import { type HostPort } from "./host";
import { startHostWatchdog } from "./host-watchdog";
import createWatchdogWorker from "./host-watchdog-worker?nodeWorker";
import {
  HOST_BAD_START_EXIT_CODE,
  type HostStart,
  HostStartSchema,
} from "./protocol";
import { runHost } from "./run-host";
import { watchParent } from "./watch-parent";

/**
 * The workspace's host process: an Electron utility process the main
 * process forks for one workspace (`workspace-host.ts` in Studio), with the
 * start as its one argument. Runs the host (`run-host.ts`) on the ports
 * main grants it through `process.parentPort`, and ends when main does.
 *
 * Plain Node otherwise: nothing here or below it imports Electron, which
 * the main build's guard enforces (`electron-builder/no-electron-in-workspace.ts`).
 * `host-worker.ts` runs the same host in a plain Node worker thread.
 */

/** How often the host looks for its main process. */
const PARENT_CHECK_MS = ms("1 second");

/** What this process uses of Electron's `process.parentPort`. */
interface ParentPort {
  on(
    event: "message",
    listener: (event: { data: unknown; ports: HostPort[] }) => void,
  ): void;
}

function readStart(): HostStart | undefined {
  try {
    return HostStartSchema.parse(JSON.parse(process.argv[2] ?? ""));
  } catch {
    return undefined;
  }
}

function exitWith(code: number, why?: string): never {
  if (why !== undefined) {
    process.stderr.write(`Workspace host ${process.pid}: ${why}\n`);
  }
  process.exit(code);
}

// Every import above has loaded by the time this line runs.
const loadedAt = Date.now();

// A logout, a stop of the app's process group and Ctrl-C in a terminal
// signal every process at once. Main's quit stops the workspace here stage
// by stage and then ends this process, and its port closing or its pid
// going ends it where main is gone (`watchParent`).
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => undefined);
}

const start = readStart();
if (!start) {
  exitWith(HOST_BAD_START_EXIT_CODE, "its start could not be read");
}
if (!("parentPort" in process)) {
  exitWith(HOST_BAD_START_EXIT_CODE, "not started as a utility process");
}
// Electron sets it on a utility process; its type is in electron.d.ts, which
// this package does not load.
const parentPort = process.parentPort as ParentPort;

watchParent({
  exit: () => {
    endAtOnce(`its main process ${start.parentPid} is gone`);
  },
  intervalMs: PARENT_CHECK_MS,
  parentPid: start.parentPid,
});

// Where each worker's code is, which only this build knows: Studio's build
// emits each as a chunk of its own. Pages web_fetch reads turn into Markdown
// in a thread, under a time limit, as PDFs and Office files are read, pictures are encoded, joined and drawn
// in a thread of their own, and folder watchers open and close in a thread
// of their own, where a slow close holds no chat.
setHtmlToMarkdownWorkerFactory(createHtmlToMarkdownWorker);
setOfficeTextWorkerFactory(createOfficeTextWorker);
setPdfWorker({ start: createPdfPagesWorker, wasmPath: pdfiumWasmPath() });
setPictureWorkerFactory(createPictureWorker);
installWatcherWorker();

// A held thread told to main and its stack taken from a worker before
// main's heartbeat kills the host, and a stalled one's for its stall line.
const watchdog = startHostWatchdog(createWatchdogWorker, start.parentPid);

runHost<HostPort>({
  asHostPort: (port) => port,
  endWithoutMain: endAtOnce,
  exit: exitWith,
  grants: (listener) => {
    parentPort.on("message", ({ data, ports }) => {
      listener(data, ports[0]);
    });
  },
  loadedAt,
  start,
  watchdog,
});
