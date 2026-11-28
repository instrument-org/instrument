import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * How the app writes over a file the person has open: a text editor's save
 * (`files.write`) and a viewer's (`viewer-saves.ts`).
 */

/**
 * Writes a file whole or not at all: into a new file beside it, then renamed
 * over it, so a crash or a full disk mid-write leaves the old file rather
 * than half of the new one. The file keeps its permissions, and a link is
 * written through to the file it points at.
 */
export async function writeWhole(filePath: string, content: Uint8Array) {
  const target = await fs.realpath(filePath).catch(() => filePath);
  const mode = await fs.stat(target).then(
    (stats) => stats.mode & 0o7777,
    () => null,
  );
  const staging = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomUUID().slice(0, 8)}.tmp`,
  );
  try {
    await fs.writeFile(staging, content);
    if (mode !== null) {
      await fs.chmod(staging, mode);
    }
    await fs.rename(staging, target);
  } catch (error) {
    await fs.rm(staging, { force: true });
    throw error;
  }
}

/**
 * Each file's writes in turn, keyed by the file a link resolves to, so two
 * writers holding the same version cannot both pass the check before either
 * lands: the second sees the first's write. This
 * orders the app's own writers only; anything else writing the file can
 * still slip in between.
 */
const writeChains = new Map<string, Promise<unknown>>();

export async function oneWriterAt<T>(filePath: string, work: () => Promise<T>) {
  const key = await fs.realpath(filePath).catch(() => path.resolve(filePath));
  const run = (writeChains.get(key) ?? Promise.resolve()).then(work, work);
  const settled = run.catch(() => {
    // The caller hears the failure through `run`; the next write still goes.
  });
  writeChains.set(key, settled);
  void settled.then(() => {
    if (writeChains.get(key) === settled) {
      writeChains.delete(key);
    }
  });
  return run;
}
