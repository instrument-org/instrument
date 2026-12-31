import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, onTestFinished, vi } from "vitest";

import { AbsolutePathSchema } from "../schemas/paths";
import { toTrash } from "./trash-folder";
import { setWatcherWorkerFactory, watch } from "./watcher-worker/client";

// Only Windows refuses to move a folder with a watched one in it.
it.runIf(process.platform === "win32")(
  "moves a folder while the folders in it are watched, before and during the move",
  async () => {
    const dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "trash-folder-")),
    );
    setWatcherWorkerFactory(
      (options) =>
        new Worker(
          new URL("watcher-worker/worker.ts", import.meta.url),
          options,
        ),
    );
    onTestFinished(() => {
      setWatcherWorkerFactory(undefined);
      fs.rmSync(dir, { force: true, recursive: true });
    });
    const work = path.join(dir, "work");
    const site = path.join(work, "site");
    fs.mkdirSync(site, { recursive: true });
    const beside = path.join(dir, "beside");
    fs.mkdirSync(beside);
    /** Watches a folder, and once a write in it is heard, so are the opens asked for before it done. */
    const hears = async (folder: string, heard: () => void) => {
      await vi.waitFor(
        () => {
          fs.writeFileSync(path.join(folder, "a.md"), String(Date.now()));
          expect(heard).toHaveBeenCalled();
        },
        { timeout: 10_000 },
      );
    };
    const heardSite = vi.fn();
    const told = vi.fn();
    watch(site, heardSite).on("error", told);
    await hears(site, heardSite);

    const move = vi.fn(async (item: string) => {
      // The owner would read the folder again, and hold it open, once told.
      expect(told).not.toHaveBeenCalled();
      watch(site, () => undefined).on("error", () => undefined);
      const heardBeside = vi.fn();
      watch(beside, heardBeside);
      await hears(beside, heardBeside);
      fs.renameSync(item, path.join(dir, "trashed"));
      return "trashed";
    });
    await toTrash({ move }, AbsolutePathSchema.parse(work));

    expect(move).toHaveBeenCalledOnce();
    expect(told).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(dir, "trashed", "site"))).toBe(true);
  },
  30_000,
);
