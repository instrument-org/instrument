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
 * - `trashed-from-folder/<id>/`, made when a chat trashed here is taken
 *   out of the workspace folder, with the files of it only the folder had
 *   (another device's lines never taken in, a version of this device's own
 *   file it did not send), and what was taken in of the chat after its
 *   local copy went: once the chat is back from the Trash, by the
 *   app or by a person, they are put back into it and the chat is sent
 *   whole, and the folder goes; it is dropped a month after it was made;
 * - `asides/devices/` and `asides/chats/`, laid out as the local copy, the
 *   folder's copy of one of this device's whole files that another build
 *   changed in the workspace folder while this one changed it too;
 * - `removed/<id>/`, the local copy of a chat another device trashed, moved
 *   here whole, put back if the chat comes back to the workspace folder and
 *   dropped a month after it went, unless most chats went with it or the
 *   workspace folder is missing;
 * - `unlisted/<id>`, an empty file saying the workspace folder stopped
 *   listing the chat along with most of the others, which no person did: the
 *   chat stays, and nothing of it is sent until the folder lists it again.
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
    removedDir: path.join(root, "removed"),
    unlistedDir: path.join(root, "unlisted"),
  };
}
