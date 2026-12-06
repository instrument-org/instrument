import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type LiveEvent } from "../rpc/publisher";
import { WorkspaceDirSchema } from "../schemas/paths";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import * as folderWatch from "./folder-watch";
import { setWorkspaceInFront } from "./in-front";
import { createProject } from "./chat/projects";
import { changesTo } from "./live-changes";
import { memoryDir } from "./memory/store";
import { DEVICE_B } from "./records/test-records";
import { SYNCED_DOMAINS, type SyncedDomain } from "./synced-store/domains";
import { closeHeldStores, heldStore } from "./synced-store/held-stores";
import * as devices from "./synced-store/watch-devices";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

let root: string;
let controller: AbortController;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "live-changes-"));
  createMockChatConfigForDir(path.join(root, "tasks", "live-changes"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    rootDir: WorkspaceDirSchema.parse(root),
  });
  controller = new AbortController();
});

afterEach(async () => {
  controller.abort();
  setWorkspaceInFront(false);
  vi.restoreAllMocks();
  await closeHeldStores();
  await fs.rm(root, { force: true, recursive: true });
});

function heardOf(event: LiveEvent) {
  const heard = vi.fn();
  const changes = changesTo(event, controller.signal);
  void (async () => {
    for await (const _ of changes) {
      heard();
    }
  })().catch(() => undefined);
  return heard;
}

/**
 * Makes a change again until one is heard: one made while a store is still
 * opening is part of its first read, which a live route reads from anyway.
 */
async function untilHeard(heard: () => void, change: () => Promise<void>) {
  await vi.waitFor(
    async () => {
      await change();
      expect(heard).toHaveBeenCalled();
    },
    { interval: 300, timeout: 10_000 },
  );
}

async function writeAsAnotherDevice(domain: SyncedDomain) {
  const store = await heldStore(domain, { device: DEVICE_B, rootDir: root });
  await store.apply([{ key: crypto.randomUUID(), t: "set", value: {} }]);
}

const shown = Object.entries(SYNCED_DOMAINS).flatMap(([domain, how]) =>
  "event" in how
    ? // Object.entries widens the keys of a const object to string.
      [{ domain: domain as SyncedDomain, event: how.event }]
    : [],
);

describe("every synced store shown through an event", () => {
  it.each(shown)(
    "says $event when another device changes $domain",
    async ({ domain, event }) => {
      const heard = heardOf(event);
      await untilHeard(heard, () => writeAsAnotherDevice(domain));
      expect(heard).toHaveBeenCalled();
    },
    15_000,
  );

  // A window coming forward starts the same look for every store, so one
  // store stands for all.
  it.each(shown.slice(0, 1))(
    "says $event for a change to $domain the watch missed, once a window comes forward",
    async ({ domain, event }) => {
      vi.spyOn(devices, "watchDevices").mockReturnValue(() => undefined);
      const heard = heardOf(event);
      await untilHeard(heard, async () => {
        await writeAsAnotherDevice(domain);
        setWorkspaceInFront(true);
      });
      expect(heard).toHaveBeenCalled();
    },
    15_000,
  );
});

it("names every store so no file reads as another's conflict copy", () => {
  for (const domain of Object.keys(SYNCED_DOMAINS)) {
    expect(domain).toMatch(/^[a-z][a-z0-9]*$/);
  }
});

it("watches once however many listen, until the last stops", () => {
  const stop = vi.fn();
  const watch = vi.spyOn(folderWatch, "watchFolder").mockReturnValue(stop);
  const first = new AbortController();
  const second = new AbortController();
  changesTo("skill.changed", first.signal);
  changesTo("skill.changed", second.signal);
  expect(watch).toHaveBeenCalledTimes(1);
  first.abort();
  expect(stop).not.toHaveBeenCalled();
  second.abort();
  expect(stop).toHaveBeenCalledTimes(1);
});

it("waits for a missing memory folder without making it, then says so", async () => {
  const heard = heardOf("memory.changed");
  await expect(fs.stat(memoryDir())).rejects.toThrow();
  await fs.mkdir(memoryDir());
  // The folder can go unreported by its parent's watcher, and is then found
  // by the look each second, which a loaded machine can stretch.
  await vi.waitFor(() => expect(heard).toHaveBeenCalled(), {
    interval: 100,
    timeout: 10_000,
  });
}, 15_000);

it("hears an instructions file saved in a project's folder outside the workspace", async () => {
  const site = await fs.mkdtemp(path.join(os.tmpdir(), "live-changes-site-"));
  try {
    await createProject({ folder: site, name: "Site" });
    const watch = vi.spyOn(folderWatch, "watchFolder");
    const heard = heardOf("project.changed");
    await vi.waitFor(() =>
      expect(watch).toHaveBeenCalledWith(site, expect.anything()),
    );
    await untilHeard(heard, () =>
      fs.writeFile(path.join(site, "CLAUDE.md"), `${crypto.randomUUID()}\n`),
    );
  } finally {
    await fs.rm(site, { force: true, recursive: true });
  }
}, 15_000);
