import { setWatcherWorkerFactory } from "./client";
import createWatcherWorker from "./worker?nodeWorker";

/**
 * Opens this process's folder watches in a worker thread of its own
 * (`client.ts`), so a watcher's slow `close` holds that thread and not the
 * one serving windows or chats. For a process Studio's build makes (main,
 * the host), which is what turns the import above into a worker.
 */
export function installWatcherWorker(): void {
  setWatcherWorkerFactory(createWatcherWorker);
}
