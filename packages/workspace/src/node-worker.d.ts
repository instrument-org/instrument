// What a `?nodeWorker` import is, as electron-vite builds it into Studio's
// main bundle, which the workspace's host process is part of: a function
// that starts the imported module as a worker thread.
declare module "*?nodeWorker" {
  import { type Worker, type WorkerOptions } from "node:worker_threads";

  export default function startWorker(options: WorkerOptions): Worker;
}
