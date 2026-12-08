import path from "node:path";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";

/**
 * Where the local copy of a workspace's records is, in its machine folder:
 *
 * - `devices/` and `chats/`, laid out like `.instrument/devices/` and
 *   `.instrument/chats/`, which every reader and writer in the app uses;
 * - `arriving/<id>/`, a chat the copier is taking in from the workspace
 *   folder for the first time, moved into `chats/` once every log and
 *   setting of it is here, so a chat is never listed part read;
 * - `trashed/<id>`, an empty file saying a chat trashed here is still to be
 *   taken out of the workspace folder, so the copier neither takes it in
 *   again nor sends it;
 * - `trashed-from-folder/<id>/`, the files of a chat trashed here that only
 *   the workspace folder had as it was taken out (another device's lines
 *   never taken in), put back into the chat if it comes back from the
 *   Trash, and dropped a month after it went there;
 * - `asides/devices/` and `asides/chats/`, laid out as the local copy, the
 *   folder's copy of one of this device's whole files that another build
 *   changed in the workspace folder while this one changed it too;
 * - `unsent/<id>/`, this device's files of a chat another device trashed
 *   that held what this one had not sent yet, put back into the chat if it
 *   comes back to the workspace folder.
 */
export function localRecordsLayout(machineDir: string) {
  const root = path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.records);
  return {
    arrivingDir: path.join(root, "arriving"),
    chatsDir: path.join(root, "chats"),
    devicesDir: path.join(root, "devices"),
    root,
    trashedDir: path.join(root, "trashed"),
    trashedFromFolderDir: path.join(root, "trashed-from-folder"),
    unsentDir: path.join(root, "unsent"),
  };
}
