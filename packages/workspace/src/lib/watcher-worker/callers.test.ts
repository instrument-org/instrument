import { createHook } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker, type WorkerOptions } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { volumeChanges } from "../chat/computer-places";
import { liveComputerFolder } from "../chat/live-computer-folder";
import { afterFolderAppears } from "../folder-appears";
import { watchFolder } from "../folder-watch";
import { watchGroups } from "../local-records/watch-groups";
import { RecordArrivals } from "../records/arrivals";
import { DEVICE_A } from "../records/test-records";
import { watchDevices } from "../synced-store/watch-devices";
import { setWatcherWorkerFactory } from "./client";

/** How many watches the callers asked the watcher client for. */
const asked = vi.hoisted(() => ({ count: 0 }));
vi.mock(import("./client"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    watch: ((...args: Parameters<typeof original.watch>) => {
      asked.count += 1;
      return original.watch(...args);
    }) as typeof original.watch,
  };
});

const startWorker = (options: WorkerOptions) =>
  new Worker(new URL("worker.ts", import.meta.url), options);

const { chatId } = createMockChatConfig(ChatIdSchema.parse("watcher-callers"));

let dir: string;
let opened = 0;
const hook = createHook({
  init(_id, type) {
    if (type === "FSEVENTWRAP") {
      opened += 1;
    }
  },
});

beforeEach(() => {
  dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "watcher-callers-")),
  );
  asked.count = 0;
  opened = 0;
  setWatcherWorkerFactory(startWorker);
  hook.enable();
});

afterEach(() => {
  hook.disable();
  setWatcherWorkerFactory(undefined);
  fs.rmSync(dir, { force: true, recursive: true });
});

/** Starts what follows a generator to its first wait, answering its stop. */
function following(events: AsyncGenerator<unknown>, stop: AbortController) {
  void events.next().catch(() => undefined);
  return () => {
    stop.abort();
    void events.return(undefined);
  };
}

/**
 * Every watch the app keeps of a folder, in main and in the host, opens its
 * watcher in the watcher worker, where a slow close holds no window or chat.
 */
describe("the app's folder watches, with a watcher worker", () => {
  it.each<[string, () => () => void]>([
    [
      "watchFolder",
      () => watchFolder(dir, { depth: 1, onChange: () => undefined }),
    ],
    [
      "afterFolderAppears",
      () => afterFolderAppears(path.join(dir, "later"), () => undefined),
    ],
    ["watchGroups", () => watchGroups(dir, () => undefined)],
    [
      "watchDevices",
      () =>
        watchDevices({
          devicesDir: dir,
          isOurs: () => true,
          onChange: () => undefined,
          onError: () => undefined,
          platform: process.platform,
        }),
    ],
    [
      "RecordArrivals",
      () => {
        const arrivals = new RecordArrivals({
          chatsDir: dir,
          device: DEVICE_A,
          onArrival: () => undefined,
        });
        void arrivals.start();
        return () => {
          arrivals.stop();
        };
      },
    ],
    [
      "liveComputerFolder",
      () => {
        const stop = new AbortController();
        return following(
          liveComputerFolder({
            chatId,
            files: {},
            path: dir,
            signal: stop.signal,
          }),
          stop,
        );
      },
    ],
  ])("%s", async (_name, start) => {
    const stop = start();
    await vi.waitFor(() => {
      expect(asked.count).toBeGreaterThan(0);
    });
    stop();
    expect(opened).toBe(0);
  });

  // Windows has no folder the system mounts disks in.
  it.skipIf(process.platform === "win32")("volumeChanges", async () => {
    const stop = new AbortController();
    const end = following(volumeChanges(stop.signal), stop);
    await vi.waitFor(() => {
      expect(asked.count).toBeGreaterThan(0);
    });
    end();
    expect(opened).toBe(0);
  });
});
