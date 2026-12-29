import { isOpBatch, type OpBatch } from "@/shared/op-batch";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * The batches a window sent one of main's stores (the drafts, the
 * bookmarks) before the store was open, kept in the workspace's machine
 * folder until they are applied. The store opens only after the launch's
 * upgrades, and a quit approved while they run ends the app with the start
 * never settled, so a batch waiting in memory alone would go with it. Each
 * launch appends to a file of its own, a line per batch with when main
 * received it, so a line cut off by the process ending loses that batch
 * alone; the next launch to open the store applies every launch's file in
 * order, after its own upgrades, and deletes each once what it changed is
 * saved. A quit keeps the drafts it could not save the same way
 * (`saveUnsavedDrafts`).
 */

/** A batch kept for its store, with when main received it, in ms. */
export interface HeldBatch<Op> {
  at: number;
  batch: OpBatch<Op>;
  /** The file it was kept in, one for each launch. */
  file: string;
  /** Whether a launch before this one received it. */
  isEarlier: boolean;
}

/** This launch's file in each store's folder, named so the launches sort by when they began. */
const LAUNCH_FILE = `${Date.now().toString()}-${randomUUID().slice(0, 8)}.jsonl`;

export function waitingBatches<Op>(
  /** The store's folder of them, in the machine folder. */
  dir: () => string,
) {
  return {
    /**
     * Appends a batch to this launch's file, synchronously, so it is on disk
     * before a quit can end the app. Answers whether it was written.
     */
    hold(batch: OpBatch<Op>): boolean {
      try {
        const folder = dir();
        fs.mkdirSync(folder, { recursive: true });
        // oxlint-disable-next-line studio/no-sync-content-read, studio/no-sync-write -- a line in the machine folder, on local disk, that has to land before a quit under way can end the app
        fs.appendFileSync(path.join(folder, LAUNCH_FILE), lineOf(batch));
        return true;
      } catch {
        return false;
      }
    },

    /**
     * Keeps `batch` in place of all that `files` keep, this launch's own
     * included, as synchronously as `hold`. Answers whether it was written;
     * where it was not, `files` are as they were.
     */
    replace(files: readonly string[], batch: OpBatch<Op>): boolean {
      const own = path.join(dir(), LAUNCH_FILE);
      const unfinished = `${own}.new`;
      try {
        // oxlint-disable-next-line studio/no-sync-write -- as `hold`'s line
        fs.writeFileSync(unfinished, lineOf(batch));
        fs.renameSync(unfinished, own);
      } catch {
        return false;
      }
      this.remove(files.filter((file) => file !== own));
      return true;
    },

    /**
     * Every batch kept, the earliest launch's first and each file's in the
     * order it was received, with the files they came from. A line that does
     * not read as a batch, as one cut off by the process ending, is passed
     * over.
     */
    async read(): Promise<{ files: string[]; held: HeldBatch<Op>[] }> {
      const folder = dir();
      let names: string[];
      try {
        names = await fs.promises.readdir(folder);
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return { files: [], held: [] };
        }
        throw error;
      }
      const files = names
        .filter((name) => name.endsWith(".jsonl"))
        .toSorted(
          (a, b) =>
            Number.parseInt(a, 10) - Number.parseInt(b, 10) ||
            a.localeCompare(b),
        )
        .map((name) => path.join(folder, name));
      const held: HeldBatch<Op>[] = [];
      for (const file of files) {
        const isEarlier = path.basename(file) !== LAUNCH_FILE;
        const text = await fs.promises.readFile(file, "utf8");
        for (const line of text.split("\n")) {
          const read = heldOf<Op>(line);
          if (read !== undefined) {
            held.push({ ...read, file, isEarlier });
          }
        }
      }
      return { files, held };
    },

    /**
     * Deletes the files whose batches were applied. One Windows still holds
     * past the retries is left for the next launch, whose replay of a batch
     * already applied changes nothing.
     */
    remove(files: readonly string[]): void {
      for (const file of files) {
        try {
          fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 });
        } catch {
          // Left for the next launch.
        }
      }
    },
  };
}

/** A batch as a line of its file, received now. */
function lineOf(batch: OpBatch<unknown>): string {
  return `${JSON.stringify({ at: Date.now(), batch })}\n`;
}

function heldOf<Op>(
  line: string,
): Omit<HeldBatch<Op>, "file" | "isEarlier"> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    if (
      typeof value === "object" &&
      value !== null &&
      "at" in value &&
      typeof value.at === "number" &&
      "batch" in value &&
      isOpBatch<Op>(value.batch)
    ) {
      return { at: value.at, batch: value.batch };
    }
  } catch {
    // Cut off, or not a line this build wrote.
  }
  return undefined;
}
