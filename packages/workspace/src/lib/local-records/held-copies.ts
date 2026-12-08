import path from "node:path";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";

import { ACTIVITY_FOLDER, MONTH_FILE } from "../activity/log-file";
import { type DeviceId } from "../records/device-id";
import { SYNCED_DOMAINS, type SyncedDomain } from "../synced-store/domains";
import {
  isSyncedFileName,
  syncedFileName,
} from "../synced-store/synced-record";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import { workspaceLayout } from "../workspace-layout";
import { type CopiedKind, RecordsCopy } from "./records-copy";
import { workspacePositions, workspaceTakenIn } from "./sent-positions";

/** A synced store's files: its own `<domain>.jsonl`, and the copies set aside beside it. */
export function syncedKind(domain: SyncedDomain): CopiedKind {
  const aside = new RegExp(`^${domain}-aside-[0-9a-z]+\\.jsonl$`);
  return {
    covers: (name) => isSyncedFileName(name, domain),
    diverged: "set-aside",
    folder: "",
    isOwn: (name) => name === syncedFileName(domain) || aside.test(name),
  };
}

/** The activity log's month files, whose lines stand alone and merge. */
export const ACTIVITY_KIND: CopiedKind = {
  covers: (name) => MONTH_FILE.test(name),
  diverged: "merge",
  folder: ACTIVITY_FOLDER,
  isOwn: (name) => MONTH_FILE.test(name),
};

const SYNCED_KINDS = new Map(
  Object.keys(SYNCED_DOMAINS).map((domain) => {
    const synced = domain as SyncedDomain; // Object.keys widens to string[]
    return [synced, syncedKind(synced)];
  }),
);

/** The kind of a synced store's files, the same object every time, as a copy compares them. */
export function kindOfDomain(domain: SyncedDomain): CopiedKind {
  const kind = SYNCED_KINDS.get(domain);
  if (!kind) {
    throw new Error(`No synced store is called ${domain}`);
  }
  return kind;
}

/** The local copy's devices folder, in a workspace's machine folder. */
export function localDevicesDir(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.records, "devices");
}

/** One copy per workspace and device in the process, started on first use. */
const copies = new Map<string, RecordsCopy>();

/**
 * The local copy of the workspace this process runs, as the device it runs
 * as: the only workspace whose machine folder and `workspace.db` it knows.
 * Undefined for any other workspace or device (tests and scripts that name a
 * folder of their own, or write as another device), which is then read and
 * written where it is.
 */
export function recordsCopyOf({
  device,
  rootDir,
}: {
  device: DeviceId;
  rootDir: string;
}): RecordsCopy | undefined {
  if (!hasWorkspaceConfig()) {
    return undefined;
  }
  const config = getWorkspaceConfig();
  if (
    path.resolve(config.rootDir) !== path.resolve(rootDir) ||
    device !== config.deviceId
  ) {
    return undefined;
  }
  const local = localDevicesDir(config.workspaceMachineDir);
  const key = `${path.resolve(rootDir)}\0${local}\0${device}`;
  let copy = copies.get(key);
  if (!copy) {
    copy = new RecordsCopy({
      device,
      folderDevicesDir: workspaceLayout(rootDir).devicesDir,
      kinds: [...SYNCED_KINDS.values(), ACTIVITY_KIND],
      localDevicesDir: local,
      onError: (error) => {
        if (process.env.NODE_ENV !== "test") {
          console.warn("Could not copy the workspace's records", error);
        }
      },
      positions: workspacePositions(),
      takenIn: workspaceTakenIn(),
    });
    copies.set(key, copy);
    copy.start();
  }
  return copy;
}

/**
 * Answers once every copy has sent and taken in all it had waiting; for
 * tests where another device reads what this one wrote.
 */
export async function settleRecordsCopies(): Promise<void> {
  await Promise.all([...copies.values()].map((copy) => copy.settled()));
}

/**
 * Sends what every copy has waiting, for at most `waitMs`: a quit's last
 * chance, after which the next launch sends the rest.
 */
export async function flushRecordsCopies(waitMs: number): Promise<void> {
  await Promise.all([...copies.values()].map((copy) => copy.flush(waitMs)));
}

/** Stops every copy and forgets it; for tests that start a workspace over. */
export function closeRecordsCopies(): void {
  for (const copy of copies.values()) {
    copy.close();
  }
  copies.clear();
}
