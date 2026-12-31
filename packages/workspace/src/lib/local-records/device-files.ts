import { TAB_GROUPS_FILE_NAME } from "@instrument-org/shared";

import { ACTIVITY_FOLDER, MONTH_FILE } from "../activity/log-file";
import { DEVICE_FILE_NAME } from "../records/device-file";
import { DEVICE_CONNECTIONS_FILE_NAME } from "../records/device-connections-file";
import { DEVICE_MODELS_FILE_NAME } from "../records/device-models-file";
import { DEVICE_NOTICES_FILE_NAME } from "../records/device-notices-file";
import { DEVICE_STATUS_FILE_NAME } from "../records/device-status-file";
import { IN_USE_FILE_NAME } from "../records/in-use-file";
import { SYNCED_DOMAINS, type SyncedDomain } from "../synced-store/domains";
import {
  isSyncedFileName,
  syncedFileName,
} from "../synced-store/synced-record";
import { type CopiedKind } from "./records-copy";

/**
 * The files the copier keeps in each device's folder (`.instrument/devices/
 * <device>/`): every synced store's, the activity log's, and the files a
 * device rewrites whole to say what it is and has open.
 */

/** Every chat's row as a computer lists it, for a phone (`chat/chat-list-file.ts`). */
export const CHAT_LIST_FILE_NAME = "chat-list.json";

/** A synced store's files: its own `<domain>.jsonl`, and the copies set aside beside it. */
export function syncedKind(domain: SyncedDomain): CopiedKind {
  const aside = new RegExp(`^${domain}-aside-[0-9a-z]+\\.jsonl$`);
  return {
    covers: (name) => isSyncedFileName(name, domain),
    diverged: "set-aside",
    folder: "",
    id: domain,
    isOwn: (name) => name === syncedFileName(domain) || aside.test(name),
  };
}

/** The activity log's month files, whose lines stand alone and merge, and which a person clears. */
export const ACTIVITY_KIND: CopiedKind = {
  covers: (name) => MONTH_FILE.test(name),
  diverged: "merge",
  folder: ACTIVITY_FOLDER,
  id: "activity",
  isOwn: (name) => MONTH_FILE.test(name),
  losesLines: true,
};

const SYNCED_KINDS = new Map(
  Object.keys(SYNCED_DOMAINS).map((domain) => {
    const synced = domain as SyncedDomain; // Object.keys widens to string[]
    return [synced, syncedKind(synced)];
  }),
);

/** A file its device rewrites whole, by its one name. */
function wholeKind(name: string, ownOnly = false): CopiedKind {
  return {
    covers: (each) => each === name,
    diverged: "set-aside",
    folder: "",
    id: name,
    isOwn: (each) => each === name,
    mode: "whole",
    ownOnly,
  };
}

/** Every kind of file in a device's folder. */
export const DEVICES_KINDS: readonly CopiedKind[] = [
  ...SYNCED_KINDS.values(),
  ACTIVITY_KIND,
  // Which computer a device is, which every reader names it by.
  wholeKind(DEVICE_FILE_NAME),
  // Read by the other computers' History.
  wholeKind(TAB_GROUPS_FILE_NAME),
  // Whether a computer is awake, read by a phone and by the other
  // computers' Settings.
  wholeKind(DEVICE_STATUS_FILE_NAME),
  // The models a computer can run, read by the other devices.
  wholeKind(DEVICE_MODELS_FILE_NAME),
  // The accounts and keys it runs them through, by name.
  wholeKind(DEVICE_CONNECTIONS_FILE_NAME),
  // What its chats tell the person, shown by the computer they are using.
  wholeKind(DEVICE_NOTICES_FILE_NAME),
  // Whether a phone or an iPad has the app open, read by every computer.
  wholeKind(IN_USE_FILE_NAME),
  // Read only by a phone.
  wholeKind(CHAT_LIST_FILE_NAME, true),
];

/** The kind of a synced store's files, the same object every time, as a copy compares them. */
export function kindOfDomain(domain: SyncedDomain): CopiedKind {
  const kind = SYNCED_KINDS.get(domain);
  if (!kind) {
    throw new Error(`No synced store is called ${domain}`);
  }
  return kind;
}
