import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { sleep } from "radashi";

import {
  type JsonRecordRead,
  readJsonRecord,
  setAsideUnreadableRecord,
} from "../json-record-file";
import { workspaceMachineDir } from "../workspace-machine-dir";

/** How many times a file that would not read is read again, for another program holding it. */
const READ_RETRIES = 3;
/** The first wait, and the step each further one adds to it. */
const READ_RETRY_STEP_MS = 20;

/**
 * Where Settings › Permissions is kept: on this computer's side of the
 * workspace, since its folder rules name this computer's paths.
 */
export function permissionsFile(): string {
  return permissionsFileIn(workspaceMachineDir());
}

/** The same file for a machine folder named outright, for the launch's steps. */
export function permissionsFileIn(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.permissions);
}

/**
 * The permissions file as it stands. One that is there and still would not
 * read after a moment is `unreadable`, never missing: a missing file is a
 * person who changed nothing, and an unreadable one may close folders.
 */
export async function readPermissionsFile(): Promise<JsonRecordRead> {
  let read = await readJsonRecord(permissionsFile());
  for (
    let attempt = 1;
    read.kind === "unreadable" && attempt <= READ_RETRIES;
    attempt++
  ) {
    await sleep(READ_RETRY_STEP_MS * attempt);
    read = await readJsonRecord(permissionsFile());
  }
  return read;
}

/** Sets a permissions file that will not read aside as a copy, so a reset can start a new one. */
export async function setAsideUnreadablePermissions(): Promise<void> {
  await setAsideUnreadableRecord(permissionsFile());
}

/** What the agent reads while the permissions file will not read. */
export const PERMISSIONS_UNREAD =
  "the file that keeps what the person allows and doesn't allow can't be read, so no program runs and only your work folder is open. Don't look for another way in; tell the person that resetting permissions in Settings › Permissions fixes it, and that a copy of the file is kept.";

/** The same, as the person reads it in the agent's refused ask. */
export const PERMISSIONS_UNREAD_WHY = "Your permissions couldn’t be read.";
