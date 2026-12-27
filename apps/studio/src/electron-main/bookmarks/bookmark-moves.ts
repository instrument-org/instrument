import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import {
  type PathMove,
  readJsonRecordSync,
  updateJsonRecordSync,
} from "@instrument-org/workspace/launch";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * The folders that moved on this computer whose bookmarks are not yet written
 * where they went, in the workspace's machine folder. The bookmarks are a
 * synced store, which takes a change only once it is open and has read what
 * the other computers wrote, so a move notes itself here and
 * `serve-bookmarks.ts` takes it off once the bookmarks have followed it, on
 * this launch or a later one.
 */
const MovesSchema = z.object({
  moves: z.array(z.object({ from: z.string(), to: z.string() })),
});

function fileOf(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.bookmarkMoves);
}

function movesIn(record: unknown): PathMove[] {
  const read = MovesSchema.safeParse(record);
  return read.success ? read.data.moves : [];
}

/** Notes moves for the bookmarks to follow; answers nothing, since none is written yet. */
export function noteBookmarkMoves(
  machineDir: string,
  moves: readonly PathMove[],
): string[] {
  // oxlint-disable-next-line studio/no-sync-content-read -- the machine folder is on local disk, and a move at launch is synchronous
  updateJsonRecordSync(fileOf(machineDir), (held) => ({
    moves: [...movesIn(held), ...moves],
  }));
  return [];
}

/** The moves the bookmarks have yet to follow, oldest first. */
export function notedBookmarkMoves(machineDir: string): PathMove[] {
  // oxlint-disable-next-line studio/no-sync-content-read -- a file of a few lines on local disk
  const read = readJsonRecordSync(fileOf(machineDir));
  return read.kind === "read" ? movesIn(read.record) : [];
}

/** Takes the oldest `followed` moves off the note, which goes once none is left. */
export function forgetBookmarkMoves(machineDir: string, followed: number) {
  const file = fileOf(machineDir);
  const left = notedBookmarkMoves(machineDir).slice(followed);
  if (left.length === 0) {
    fs.rmSync(file, { force: true });
  } else {
    // oxlint-disable-next-line studio/no-sync-content-read -- a file of a few lines on local disk
    updateJsonRecordSync(file, () => ({ moves: left }));
  }
}
