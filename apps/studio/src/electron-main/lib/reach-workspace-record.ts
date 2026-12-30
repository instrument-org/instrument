import { type LostReason } from "@/shared/setup";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import {
  nameBehindPlaceholder,
  readWithin,
} from "@instrument-org/workspace/workspace-files";
import { PRIVATE_FOLDER_NAME } from "@instrument-org/shared";
import {
  isSystemClutter,
  KEY_FOLDER_NAMES,
  MEMORY_FOLDER_NAME,
} from "@instrument-org/workspace/launch";
import fs from "node:fs/promises";
import path from "node:path";

import { isDataless } from "./dataless";
import { errorCode, isStillSyncing, lostFor } from "./workspace-refusal";

/** How long setup waits on one read before saying the folder can't be reached. */
const REACH_TIMEOUT_MS = 60_000;

export type ReachedRecord =
  | { code?: string; kind: "lost"; reason: LostReason }
  | { kind: "ready" };

// The read of each record still going, which a second ask joins: a read a
// cloud service is slow to answer can't be called off, and another one
// started beside it would only queue behind it.
const reading = new Map<string, Promise<ReachedRecord>>();

/**
 * Reads the `workspace.json` of the workspace in `dir` off the main thread,
 * which downloads it where a cloud service keeps it by name only, so a
 * folder can be opened without the launch, or the window, waiting on the
 * download. Ready once it reads, or when the folder has none (nothing to
 * clobber); otherwise lost, for the reason the folder step says back. Gives
 * up waiting after `timeoutMs`, and a later ask joins the read still going.
 */
export async function reachWorkspaceRecord(
  dir: string,
  { timeoutMs = REACH_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<ReachedRecord> {
  const record = path.join(workspaceLayout(dir).dataDir, "workspace.json");
  let read = reading.get(record);
  if (read === undefined) {
    read = readOnce(dir, record).finally(() => {
      reading.delete(record);
    });
    reading.set(record, read);
  }
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<ReachedRecord>((resolve) => {
    timer = setTimeout(() => {
      resolve(
        isDataless(record)
          ? { kind: "lost", reason: "cloud" }
          : lostFor("ETIMEDOUT"),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([read, waited]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Brings onto this computer, off the main thread, what checking a picked
 * folder reads (`checkFolderPick`, which reads synchronously): the listing
 * of `picked` and of the folder named `name` inside it, and the record of a
 * workspace in either. A cloud service downloads each on the read, and
 * macOS asks about a folder it guards on the listing, so the window stays
 * responsive while either waits. Ready once all of it reads, or where a
 * folder isn't there (the check says so); otherwise lost, as
 * `reachWorkspaceRecord` says, giving up on each read after `timeoutMs`.
 */
export async function reachPickedFolder(
  picked: string,
  name: string,
  { timeoutMs = REACH_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<ReachedRecord> {
  for (const dir of [picked, path.join(picked, name)]) {
    const listed = await listOnce(dir, timeoutMs);
    if (listed.kind === "lost") {
      return listed;
    }
    const record = await reachWorkspaceRecord(dir, { timeoutMs });
    if (record.kind === "lost" && record.reason !== "missing") {
      return record;
    }
  }
  return { kind: "ready" };
}

/** How long a look into one of a picked folder's own folders waits. */
const LOOK_INSIDE_MS = 10_000;

/**
 * Whether `dir` is an Instrument folder a cloud service is still bringing to
 * this computer: its record hasn't arrived (`isStillSyncing`) and what has
 * could only be one's. That is something in its `.instrument/` or in
 * `Memory/`, or in two of the folders the app keeps at its top level, either
 * of which a person may have made on their own. A folder there that can't be
 * listed, or not in time, counts as having something in it, since a new
 * workspace is made where the answer is no.
 */
export async function isArrivingWorkspace(dir: string): Promise<boolean> {
  if (!isStillSyncing(dir)) {
    return false;
  }
  const entries = await readWithin(
    fs.readdir(dir, { withFileTypes: true }),
    LOOK_INSIDE_MS,
    () => new Error(`${dir} did not list in time`),
  ).catch(() => []);
  const hasSomething = async (name: string) => {
    // A link is no workspace's (`checkMoveTarget`).
    if (!entries.some((entry) => entry.name === name && entry.isDirectory())) {
      return false;
    }
    return readWithin(
      fs.readdir(path.join(dir, name)),
      LOOK_INSIDE_MS,
      () => new Error(`${name} did not list in time`),
    ).then(
      (names) =>
        names.some(
          (each) => !isSystemClutter(nameBehindPlaceholder(each) ?? each),
        ),
      () => true,
    );
  };
  const [ownData, memory, ...keyFolders] = await Promise.all(
    [PRIVATE_FOLDER_NAME, MEMORY_FOLDER_NAME, ...KEY_FOLDER_NAMES].map(
      hasSomething,
    ),
  );
  return (
    ownData === true ||
    memory === true ||
    keyFolders.filter((has) => has).length >= 2
  );
}

/** Lists `dir` off the main thread; ready when it lists or isn't there. */
async function listOnce(
  dir: string,
  timeoutMs: number,
): Promise<ReachedRecord> {
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<ReachedRecord>((resolve) => {
    timer = setTimeout(() => {
      resolve(lostFor("ETIMEDOUT"));
    }, timeoutMs);
  });
  const listed = fs.readdir(dir).then(
    (): ReachedRecord => ({ kind: "ready" }),
    (error: unknown): ReachedRecord => {
      const code = errorCode(error);
      return code === "ENOENT" || code === "ENOTDIR"
        ? { kind: "ready" }
        : lostFor(code);
    },
  );
  try {
    return await Promise.race([listed, waited]);
  } finally {
    clearTimeout(timer);
  }
}

async function readOnce(dir: string, record: string): Promise<ReachedRecord> {
  try {
    if (!(await fs.stat(dir)).isDirectory()) {
      return lostFor("ENOTDIR");
    }
  } catch (error) {
    return lostFor(errorCode(error));
  }
  try {
    await fs.readFile(record);
    return { kind: "ready" };
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT") {
      return { kind: "ready" };
    }
    return isDataless(record)
      ? { kind: "lost", reason: "cloud" }
      : lostFor(code);
  }
}
