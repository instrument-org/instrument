import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { errorCode } from "@/electron-main/lib/workspace-refusal";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/**
 * Files as the person edited them and has not saved, one file for each in the
 * workspace's machine folder: a line of JSON naming the file and the version
 * of it that was edited, then the whole edited file. It is whole, and not the
 * changes alone, so what they did outlasts the original being changed or
 * deleted.
 */
const HeadSchema = z.object({ baseVersion: z.string(), path: z.string() });

const NEWLINE = 0x0a;
/** Room for the longest path in the first line. */
const HEAD_BYTES = 16_384;

const folder = () =>
  path.join(workspaceMachineDir(), WORKSPACE_MACHINE_ENTRIES.unsavedEdits);

const keptAt = (hostPath: string) =>
  path.join(
    folder(),
    `${createHash("sha256").update(hostPath).digest("hex").slice(0, 32)}.edits`,
  );

/**
 * The edits kept for a file, or, where there are none, those of one with the
 * same bytes that is no longer where it was edited: this file, renamed or
 * moved while it was closed.
 */
export async function readUnsavedEdits({
  path: hostPath,
  version,
}: {
  path: string;
  version: string;
}): Promise<null | { baseVersion: string; data: Uint8Array<ArrayBuffer> }> {
  const own = await readKept(keptAt(hostPath));
  if (own) {
    return own;
  }
  const names = await fs.readdir(folder()).catch(emptyIfMissing([]));
  for (const name of names.filter((each) => each.endsWith(".edits"))) {
    const file = path.join(folder(), name);
    const head = await readHead(file);
    if (head?.baseVersion !== version || (await exists(head.path))) {
      continue;
    }
    const moved = await readKept(file);
    if (moved) {
      await writeUnsavedEdits({ ...moved, path: hostPath });
      await fs.rm(file, { force: true });
      return moved;
    }
  }
  return null;
}

export async function writeUnsavedEdits({
  baseVersion,
  data,
  path: hostPath,
}: {
  baseVersion: string;
  data: Uint8Array;
  path: string;
}) {
  const target = keptAt(hostPath);
  const staging = `${target}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.mkdir(folder(), { recursive: true });
  try {
    await fs.writeFile(
      staging,
      Buffer.concat([
        Buffer.from(`${JSON.stringify({ baseVersion, path: hostPath })}\n`),
        data,
      ]),
      { mode: 0o600 },
    );
    await fs.rename(staging, target);
  } finally {
    await fs.rm(staging, { force: true });
  }
}

export async function removeUnsavedEdits(hostPath: string) {
  await fs.rm(keptAt(hostPath), { force: true });
}

async function readKept(file: string) {
  const bytes = await fs.readFile(file).catch(emptyIfMissing(null));
  const head = bytes && headOf(bytes);
  return head
    ? {
        baseVersion: head.baseVersion,
        data: new Uint8Array(bytes.subarray(bytes.indexOf(NEWLINE) + 1)),
      }
    : null;
}

async function readHead(file: string) {
  const handle = await fs.open(file).catch(() => null);
  if (!handle) {
    return null;
  }
  try {
    const { buffer, bytesRead } = await handle.read({
      buffer: Buffer.alloc(HEAD_BYTES),
    });
    return headOf(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

function headOf(bytes: Buffer) {
  const end = bytes.indexOf(NEWLINE);
  try {
    return HeadSchema.parse(JSON.parse(bytes.toString("utf8", 0, end)));
  } catch {
    return null;
  }
}

/** Edits that are there and can't be read are never taken for none, since the next edit would be kept over them. */
const emptyIfMissing =
  <T>(empty: T) =>
  (error: unknown) => {
    if (errorCode(error) === "ENOENT") {
      return empty;
    }
    throw error;
  };

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  );
