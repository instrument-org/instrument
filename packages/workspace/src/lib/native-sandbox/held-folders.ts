import { closeSync, openSync, opendirSync } from "node:fs";

import { hostPathWithin } from "../host-path";
import { type MxcFilesystemPolicy } from "./mxc";

/** Each place held open, and how many running programs it is for. */
const held = new Map<string, { close: () => void; programs: number }>();

/**
 * The places a program may not open, or not change, that it could carry off
 * by renaming a folder above them: those inside a folder the policy lets it
 * change.
 */
export function movablePlaces({
  deniedPaths,
  enumeratePaths,
  readonlyPaths,
  readwritePaths,
}: MxcFilesystemPolicy): string[] {
  return [...deniedPaths, ...enumeratePaths, ...readonlyPaths].filter((place) =>
    readwritePaths.some(
      (writable) => (hostPathWithin(writable, place) ?? "/") !== "/",
    ),
  );
}

/**
 * Holds `places` open until the function returned is called. MXC limits a
 * place by its path, so renaming a folder above it would carry it out from
 * under its rule for every later command, and MXC has no rule for a rename.
 * Windows refuses to rename a folder while anything below it is open. What
 * else is in those folders can be changed as before, and the place itself
 * can still be changed, renamed or deleted by the person, but no one can
 * rename a folder above it until it is let go.
 */
export function holdInPlace(places: readonly string[]): () => void {
  const mine = places.filter((place) => {
    const holding = held.get(place);
    if (holding) {
      holding.programs += 1;
      return true;
    }
    const close = open(place);
    if (close) {
      held.set(place, { close, programs: 1 });
    }
    return close !== undefined;
  });
  return () => {
    for (const place of mine.splice(0)) {
      const holding = held.get(place);
      if (holding) {
        holding.programs -= 1;
        if (holding.programs === 0) {
          held.delete(place);
          holding.close();
        }
      }
    }
  };
}

/**
 * Opens a folder or a file, reading nothing in it; undefined where it is not
 * there, or refuses, which it does wherever it is moved. In the turn the
 * program is started, so it is open before the program can run.
 */
function open(place: string): (() => void) | undefined {
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- opened before the program runs, and nothing is listed
    const folder = opendirSync(place);
    return () => folder.closeSync();
    // oxlint-disable-next-line studio/no-read-error-as-missing -- nothing is decided by what is in it
  } catch {
    // A file, or nothing that can be opened.
  }
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- opened before the program runs, and nothing is read
    const file = openSync(place, "r");
    return () => closeSync(file);
  } catch {
    return undefined;
  }
}
