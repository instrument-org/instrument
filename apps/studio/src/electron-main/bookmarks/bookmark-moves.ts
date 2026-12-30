import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import {
  type PathMove,
  readJsonRecordSync,
  setAsideDamagedRecordSync,
  updateJsonRecordSync,
} from "@instrument-org/workspace/launch";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * The folders and files that moved on this computer whose bookmarks are not
 * yet written where they went, in the workspace's machine folder. The
 * bookmarks are a synced store, which takes a change only once it is open and
 * has read what the other computers wrote, so a move notes itself here and
 * `serve-bookmarks.ts` takes it off once the bookmarks have followed it, on
 * this launch or a later one.
 */
const NotedSchema = z.object({
  noted: z.array(
    z.object({
      /**
       * When the app renamed or moved it while it ran, in ms, and took
       * everything in it along. None for a move at launch, which may have
       * left some of it where it was.
       */
      madeAt: z.number().optional(),
      moves: z.array(z.object({ from: z.string(), to: z.string() })),
    }),
  ),
});

export type NotedMoves = z.output<typeof NotedSchema>["noted"][number];

function fileOf(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.bookmarkMoves);
}

function notedIn(record: unknown): NotedMoves[] {
  const read = NotedSchema.safeParse(record);
  return read.success ? read.data.noted : [];
}

/**
 * Notes moves for the bookmarks to follow; answers nothing, since none is
 * written yet. A note a power cut left damaged is set aside first, or no
 * later move could be noted: main is its one writer, so the host, which sets
 * its own files aside at its start, leaves this one.
 */
export function noteBookmarkMoves(
  machineDir: string,
  moves: readonly PathMove[],
  { madeAt }: { madeAt?: number } = {},
): string[] {
  const file = fileOf(machineDir);
  setAsideDamagedRecordSync(file);
  // oxlint-disable-next-line studio/no-sync-content-read -- the machine folder is on local disk, and a move at launch is synchronous
  updateJsonRecordSync(file, (held) => ({
    noted: [
      ...notedIn(held),
      { ...(madeAt === undefined ? {} : { madeAt }), moves: [...moves] },
    ],
  }));
  return [];
}

/** The moves the bookmarks have yet to follow, oldest first, those noted together as one. */
export function notedBookmarkMoves(machineDir: string): NotedMoves[] {
  // oxlint-disable-next-line studio/no-sync-content-read -- a file of a few lines on local disk
  const read = readJsonRecordSync(fileOf(machineDir));
  return read.kind === "read" ? notedIn(read.record) : [];
}

/** Takes the oldest `followed` off the note, which goes once none is left. */
export function forgetBookmarkMoves(machineDir: string, followed: number) {
  const file = fileOf(machineDir);
  const left = notedBookmarkMoves(machineDir).slice(followed);
  if (left.length === 0) {
    fs.rmSync(file, { force: true });
  } else {
    // oxlint-disable-next-line studio/no-sync-content-read -- a file of a few lines on local disk
    updateJsonRecordSync(file, () => ({ noted: left }));
  }
}
