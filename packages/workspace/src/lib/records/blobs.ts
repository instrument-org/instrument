import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import mime from "mime-types";

import { keptByNameOnly, readWithin } from "../workspace-files";
import { syncDirectory } from "./sync-directory";

/**
 * The bytes a chat's records point at (an image a tool returned, a PDF it
 * read), each in the chat's `blobs/` folder under a name made from its
 * SHA-256: `sha256-<hex>.<ext>`. The same bytes get the same name on every
 * device, so two devices writing one blob write the same file, and a blob
 * that is already there is not written again.
 */

/** The folder in a chat's records its blobs are kept in. */
export const BLOBS_FOLDER_NAME = "blobs";

const BLOB_NAME = /^sha256-[0-9a-f]{64}\.[0-9a-z]+$/;

/** Blob writes under way in this process, by path, so two of one share it. */
const writing = new Map<string, Promise<void>>();

/** Whether a name is one `writeBlob` gives. */
export function isBlobName(name: string): boolean {
  return BLOB_NAME.test(name);
}

export function blobPath(dir: string, name: string): string {
  return path.join(dir, BLOBS_FOLDER_NAME, name);
}

/**
 * Writes bytes into `<dir>/blobs/` and answers with their name: through a
 * temporary name the sync engines skip (`.~<name>.tmp`), synced to disk,
 * then renamed into place.
 */
export function writeBlob(
  dir: string,
  bytes: Uint8Array,
  mediaType: string,
): Promise<string> {
  const hex = createHash("sha256").update(bytes).digest("hex");
  const name = `sha256-${hex}.${mime.extension(mediaType) || "bin"}`;
  return writeNamed(dir, name, bytes).then(() => name);
}

/**
 * The name bytes made from other bytes are kept under in `<dir>/blobs/`:
 * the SHA-256 of what they were made from and how they were made
 * (`variant`), so making them again from the same bytes the same way finds
 * them rather than making them anew. Every device names them alike, so the
 * bytes a request sends are the ones the first device made.
 */
export function derivedBlobName(source: Uint8Array, variant: string): string {
  const hex = createHash("sha256").update(source).digest("hex");
  return `derived-sha256-${hex}-${variant}`;
}

/** Writes bytes under a name from {@link derivedBlobName}, once. */
export function writeDerivedBlob(
  dir: string,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  return writeNamed(dir, name, bytes);
}

/**
 * A blob that is not on this computer to read at once: kept by name only by
 * the service syncing the folder, or not read within the time given.
 */
export class BlobNotAtHand extends Error {}

/**
 * The bytes of a blob for a reader the person is waiting on: refused
 * without a read when its contents are only in the cloud, and refused once
 * `withinMs` pass otherwise, either way with {@link BlobNotAtHand}.
 */
export async function readBlobPromptly(
  dir: string,
  name: string,
  withinMs: number,
): Promise<Buffer> {
  const file = blobPath(dir, name);
  const late = () =>
    new BlobNotAtHand(`Blob ${name} did not read within ${withinMs} ms`);
  const started = Date.now();
  const stats = await readWithin(fs.stat(file), withinMs, late);
  if (keptByNameOnly(stats)) {
    throw new BlobNotAtHand(`Blob ${name} is kept in the cloud only`);
  }
  let reading = promptReads.get(file);
  if (!reading) {
    const read = fs.readFile(file).finally(() => promptReads.delete(file));
    promptReads.set(file, read);
    reading = read;
  }
  return readWithin(
    reading,
    Math.max(0, withinMs - (Date.now() - started)),
    late,
  );
}

/**
 * `readBlobPromptly`'s reads still under way, by path: one that outlasted
 * its reader is joined by the next rather than started again, since each
 * holds a thread until the file reads.
 */
const promptReads = new Map<string, Promise<Buffer>>();

/** The bytes of a blob, or undefined where there is none by that name. */
export async function readBlob(
  dir: string,
  name: string,
): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(blobPath(dir, name));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function writeNamed(
  dir: string,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  const target = blobPath(dir, name);
  const pending = writing.get(target);
  if (pending) {
    return pending;
  }
  const write = writeOnce(target, bytes);
  writing.set(target, write);
  return write.finally(() => writing.delete(target));
}

async function writeOnce(target: string, bytes: Uint8Array): Promise<void> {
  if (await exists(target)) {
    return;
  }
  const folder = path.dirname(target);
  await fs.mkdir(folder, { recursive: true });
  const temporary = path.join(folder, `.~${path.basename(target)}.tmp`);
  try {
    const handle = await fs.open(temporary, "w");
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
  await syncDirectory(folder);
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.stat(file);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}
