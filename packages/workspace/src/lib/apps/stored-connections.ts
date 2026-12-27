import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { get, omit } from "radashi";

import {
  readJsonRecord,
  renameWhenAllowed,
  updateJsonRecord,
} from "../json-record-file";
import { appAccountsOfDevices } from "../local-records/app-accounts-of-devices";
import { workspaceMachineDir } from "../workspace-machine-dir";
import {
  type AppConnection,
  AppConnectionSchema,
  type AppConnectionStore,
} from "./connection-record";

/**
 * Where every app stands, keyed by slug: connected on which manifest, or what
 * is missing. Not a secret, so plain JSON, but deliberately beside the key
 * files it describes, in the workspace's keys on this computer, which the
 * agent never reaches: a call goes through on this record and never on the
 * manifest's say-so, and a connection means nothing without those keys.
 *
 * Each app's entry is read on its own. One this build can't read, as a later
 * build may write, reads as no connection and stays in the file until its
 * app is connected or disconnected here.
 */
function connectionsFileIn(machineDir: string): string {
  return path.join(
    machineDir,
    WORKSPACE_MACHINE_ENTRIES.keys,
    "app-connections.json",
  );
}

/**
 * Sets aside a file that is not JSON, as a power cut can leave one, so apps
 * can be connected again; called once as the host starts, before anything
 * reads it. A file that can't be opened now is left for the next read.
 */
export async function setAsideDamagedConnections(
  machineDir: string,
): Promise<void> {
  const file = connectionsFileIn(machineDir);
  const read = await readJsonRecord(file);
  const isDamaged =
    read.kind === "unreadable" &&
    !(read.cause instanceof Error && "code" in read.cause);
  if (!isDamaged) {
    return;
  }
  const aside = `${file}.unreadable-${Date.now().toString()}`;
  try {
    await renameWhenAllowed(file, aside);
    console.error(
      `[app-connections] Kept a file that is not JSON as ${aside}`,
      read.cause,
    );
  } catch (error) {
    console.error("[app-connections] Can't set aside a damaged file", error);
  }
}

/** The slugs whose entry was logged as unreadable, each once a run. */
const logged = new Set<string>();

/** An app's entry as this build reads it, or undefined for one it can't. */
function connectionIn(slug: string, entry: unknown): AppConnection | undefined {
  const parsed = AppConnectionSchema.safeParse(entry);
  if (parsed.success) {
    return parsed.data;
  }
  if (!logged.has(slug)) {
    logged.add(slug);
    console.error(
      `[app-connections] Can't read the connection of ${slug}`,
      parsed.error,
    );
  }
  return undefined;
}

/** Every entry of the file as it was written, by slug. */
function entriesOf(record: Record<string, unknown>): Record<string, unknown> {
  const { connections } = record;
  return typeof connections === "object" && connections !== null
    ? (connections as Record<string, unknown>)
    : {};
}

/** Every entry of the file; fails where the file can't be read. */
async function readEntries(): Promise<Record<string, unknown>> {
  const read = await readJsonRecord(connectionsFileIn(workspaceMachineDir()));
  if (read.kind === "unreadable") {
    throw new Error("The apps' connections couldn't be read.", {
      cause: read.cause,
    });
  }
  return read.kind === "read" ? entriesOf(read.record) : {};
}

/** Changes the entries in one step of the file's queue; `change` answers undefined to leave them. */
async function changeEntries(
  change: (
    entries: Record<string, unknown>,
  ) => Record<string, unknown> | undefined,
): Promise<void> {
  await updateJsonRecord(connectionsFileIn(workspaceMachineDir()), (record) => {
    const connections = change(entriesOf(record));
    return connections && { connections };
  });
}

/** The apps' connections as the host keeps them. */
export const storedConnections: AppConnectionStore = {
  change: async <T extends AppConnection | undefined>(
    slug: string,
    change: (current: AppConnection | undefined) => T,
  ) => {
    const answered: { next?: T } = {};
    await changeEntries((entries) => {
      const entry = entries[slug];
      const current =
        entry === undefined ? undefined : connectionIn(slug, entry);
      const next = change(current);
      answered.next = next;
      return (
        next && {
          ...entries,
          [slug]: {
            // What a later build added to the entry stays in it.
            ...(current !== undefined &&
              omit(
                entry as Record<string, unknown>,
                Object.keys(AppConnectionSchema.shape),
              )),
            ...next,
          },
        }
      );
    });
    // Set by the change just made, whose type it has.
    return answered.next as T;
  },
  get: async (slug) => {
    const entry = (await readEntries())[slug];
    return entry === undefined ? undefined : connectionIn(slug, entry);
  },
  list: async () =>
    Object.fromEntries(
      Object.entries(await readEntries()).flatMap(([slug, entry]) => {
        const connection = connectionIn(slug, entry);
        return connection === undefined ? [] : [[slug, connection] as const];
      }),
    ),
  remove: (slug) =>
    changeEntries((entries) =>
      slug in entries ? omit(entries, [slug]) : undefined,
    ),
};

/** The slug of every app with a connection kept here, one this build can't read included. */
export async function appsWithConnection(): Promise<string[]> {
  return Object.keys(await readEntries());
}

/**
 * The accounts the apps are named with, read straight from the files of the
 * workspace at `machineDir`, for main to take out of an error report while no
 * host answers: whom each is signed in as on this computer, and those every
 * computer's files name (`appAccountsOfDevices`). A file that can't be read
 * names none.
 */
export async function connectedAccountsIn(
  machineDir: string,
): Promise<string[]> {
  const [read, named] = await Promise.all([
    readJsonRecord(connectionsFileIn(machineDir)),
    appAccountsOfDevices(machineDir),
  ]);
  const connected =
    read.kind === "read"
      ? Object.values(entriesOf(read.record)).flatMap((entry) => {
          const account = get(entry, "account");
          return typeof account === "string" ? [account] : [];
        })
      : [];
  return [...new Set([...connected, ...named])];
}
