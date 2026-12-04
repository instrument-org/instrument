import fs from "node:fs/promises";
import path from "node:path";

import { compare, type Place } from "../records/fold";
import { type WorkspacePlace } from "../synced-store/held-stores";
import {
  isSyncedFileName,
  readSyncedLines,
  syncedPlace,
} from "../synced-store/synced-record";
import { workspaceLayout } from "../workspace-layout";
import {
  parseProjectRecord,
  type ProjectRecord,
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";

/**
 * Gives back the name and folder of each project a build before 3.0 wrote
 * over. Such a build writes a project's whole record on any edit (its color,
 * its emoji, a rename, retiring it) and keeps only the fields it knows, so an
 * edit made there after a 3.0 computer adopted the project leaves its record
 * with no `name`, which no list shows, and its chats unfiled.
 *
 * The synced store's files are append-only, so the record as it was before
 * that edit is still in some device's file. For each record with no name,
 * other than one that reads as another project (`projectAliases`), the newest
 * line of its key that had a name gives `name`, `home`, `madeFolder` and
 * `hints` back, over the record as it is now, so the edit itself is kept. A
 * record no line ever named, as a second id a build before 3.0 gave a folder,
 * is left as it is.
 *
 * Reads no file when every record has a name.
 */
export async function restoreProjectNames(
  place: WorkspacePlace,
): Promise<{ restored: string[] }> {
  const store = await projectsStore(place);
  await store.caughtUp();
  const records = projectRecords(store);
  const unnamed = new Set(
    [...records].flatMap(([id, record]) =>
      record.name === undefined && !isAlias(record, records) ? [id] : [],
    ),
  );
  if (unnamed.size === 0) {
    return { restored: [] };
  }
  const named = await newestNamed(place.rootDir, unnamed);
  const writes: { id: string; record: ProjectRecord }[] = [];
  for (const [id, earlier] of named) {
    const record = records.get(id);
    if (record === undefined) {
      continue;
    }
    const { hints, home, madeFolder, name } = earlier;
    writes.push({
      id,
      record: {
        ...record,
        name,
        ...(home !== undefined && { home }),
        ...(madeFolder !== undefined && { madeFolder }),
        ...(hints !== undefined && { hints }),
      },
    });
  }
  await writeProjectRecords(store, writes);
  return { restored: writes.map(({ id }) => id) };
}

/** Whether a record is the second id of another project, read as that one. */
function isAlias(
  record: ProjectRecord,
  records: ReadonlyMap<string, ProjectRecord>,
): boolean {
  return (
    record.retired === true &&
    record.legacyId !== undefined &&
    records.get(record.legacyId)?.name !== undefined
  );
}

/**
 * The newest value of each of `keys` that had a name, from every device's
 * projects file and every copy a sync engine kept of one.
 */
async function newestNamed(
  rootDir: string,
  keys: ReadonlySet<string>,
): Promise<Map<string, ProjectRecord>> {
  const { devicesDir } = workspaceLayout(rootDir);
  const newest = new Map<string, { place: Place; record: ProjectRecord }>();
  for (const folder of await namesIn(devicesDir)) {
    for (const name of await namesIn(path.join(devicesDir, folder))) {
      if (!isSyncedFileName(name, "projects")) {
        continue;
      }
      const bytes = await fs
        .readFile(path.join(devicesDir, folder, name))
        .catch(() => undefined);
      if (bytes === undefined) {
        continue;
      }
      for (const { line, record } of readSyncedLines(bytes)) {
        if (record.t !== "set" || !keys.has(record.key)) {
          continue;
        }
        const parsed = parseProjectRecord(record.value);
        if (parsed?.name === undefined) {
          continue;
        }
        const place = syncedPlace(record, line);
        const held = newest.get(record.key);
        if (held === undefined || compare(place, held.place) > 0) {
          newest.set(record.key, { place, record: parsed });
        }
      }
    }
  }
  return new Map([...newest].map(([key, { record }]) => [key, record]));
}

/** The names in a folder; none for one that is not there or cannot be listed. */
async function namesIn(dir: string): Promise<string[]> {
  return fs.readdir(dir).catch(() => []);
}
