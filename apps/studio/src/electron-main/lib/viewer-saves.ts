import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { oneWriterAt, writeWhole } from "./write-whole";

/**
 * A viewer's save (`shared/viewers.ts`): the file it was handed, written
 * whole with what the viewer made of it, only while the file on disk is
 * still the version the viewer started from, and only once what it replaces
 * is kept. A viewer is a program an agent wrote, so its save is checked the
 * way a stranger's would be: a save over a file written since, or of no
 * bytes at all, is refused.
 *
 * The first save of each opening keeps what it replaces, so a viewer that
 * saves on every stroke still leaves the file as it was before that
 * opening: in `<versions>/<file name> <id>/v<n><ext>`, the id telling apart
 * files of one name in different folders, numbered from 1 and the newest
 * {@link KEPT_PER_FILE} kept. Contents the newest copy already has are not
 * kept twice, and a file over {@link KEPT_MAX_BYTES} keeps no copy. Nothing
 * shows the copies yet; they are there to put a file back by hand.
 */

/** How many of one file's replaced versions are kept; past it the oldest go. */
const KEPT_PER_FILE = 20;

/** The largest file a save keeps a copy of. */
export const KEPT_MAX_BYTES = 50 * 1024 * 1024;

/** Why a save was not written, in words the viewer can show, and which of the reasons it is. */
export class ViewerSaveRefusal extends Error {
  constructor(
    readonly reason: "changed" | "empty" | "missing",
    message: string,
  ) {
    super(message);
  }
}

/** The hash a file's contents are told apart by, on both sides of the bridge: SHA-256, in hex. */
export function contentHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** What a save wrote: its hash and when it was written. */
export interface ViewerSaved {
  hash: string;
  modified: number;
}

/**
 * Writes `bytes` over `file` when the file still hashes to `base`, the
 * version the viewer was handed, first keeping what it replaces in
 * `versions` where `keep` asks (the first save of an opening). Throws
 * {@link ViewerSaveRefusal} when the file is gone, has changed since, or
 * `bytes` is empty.
 */
export function saveViewerFile({
  base,
  bytes,
  file,
  keep,
  versions,
}: {
  base: string;
  bytes: Uint8Array;
  file: string;
  keep: boolean;
  versions: string;
}): Promise<ViewerSaved> {
  return oneWriterAt(file, async () => {
    if (bytes.length === 0) {
      throw new ViewerSaveRefusal(
        "empty",
        "A save with nothing in it would empty the file, so it wasn’t saved.",
      );
    }
    const current = await fs.readFile(file).catch((error: unknown) => {
      if (isMissing(error)) {
        throw new ViewerSaveRefusal(
          "missing",
          "The file was moved or deleted, so it wasn’t saved.",
        );
      }
      throw error;
    });
    if (contentHash(current) !== base) {
      throw new ViewerSaveRefusal(
        "changed",
        "The file changed since the viewer opened it, so it wasn’t saved. Open it again to see the changes.",
      );
    }
    if (keep && current.length <= KEPT_MAX_BYTES) {
      await keepReplaced({ bytes: current, file, versions });
    }
    await writeWhole(file, bytes);
    const { mtimeMs } = await fs.stat(file);
    return { hash: contentHash(bytes), modified: mtimeMs };
  });
}

/** Keeps `bytes`, what `file` holds now, as its next version, unless the newest already holds them. */
async function keepReplaced({
  bytes,
  file,
  versions,
}: {
  bytes: Uint8Array;
  file: string;
  versions: string;
}): Promise<void> {
  const resolved = await fs.realpath(file).catch(() => path.resolve(file));
  const id = createHash("sha256").update(resolved).digest("hex").slice(0, 8);
  const folder = path.join(versions, `${path.basename(resolved)} ${id}`);
  await fs.mkdir(folder, { recursive: true });
  const ext = path.extname(resolved);
  const numbered = (await fs.readdir(folder))
    .flatMap((name) => {
      const number = /^v(\d+)/.exec(name)?.[1];
      return number === undefined ? [] : [{ name, number: Number(number) }];
    })
    .toSorted((a, b) => a.number - b.number);
  const newest = numbered.at(-1);
  if (newest !== undefined) {
    const at = path.join(folder, newest.name);
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a copy that won't read is only not deduplicated; a new one is written beside it
    const held = await fs.readFile(at).catch(() => undefined);
    if (held !== undefined && contentHash(held) === contentHash(bytes)) {
      return;
    }
  }
  for (let number = (newest?.number ?? 0) + 1; ; number++) {
    const at = path.join(folder, `v${String(number)}${ext}`);
    try {
      await fs.writeFile(at, bytes, { flag: "wx" });
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        continue;
      }
      throw error;
    }
    for (const old of numbered.slice(0, -(KEPT_PER_FILE - 1))) {
      await fs.rm(path.join(folder, old.name), { force: true });
    }
    return;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
