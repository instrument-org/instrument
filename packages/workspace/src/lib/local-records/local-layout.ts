import path from "node:path";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";

/** The local copy's folder of the chats being removed for good, beside its chats folder. */
export function removingBeside(chatsDir: string): string {
  return path.join(path.dirname(chatsDir), "removing");
}

/**
 * Where the local copy of a workspace's records is, in its machine folder:
 *
 * - `devices/` and `chats/`, laid out like `.instrument/devices/` and
 *   `.instrument/chats/`, which every reader and writer in the app uses;
 * - `arriving/<id>/`, a chat the copier is taking in from the workspace
 *   folder for the first time, moved into `chats/` once every log and
 *   setting of it is here, so a chat is never listed part read;
 * - `removing/<id>/`, a chat being removed for good (`remove-chat-folders.ts`),
 *   made before anything of it goes and gone last: the copier leaves the chat
 *   alone but for taking it out of the workspace folder, the index leaves it
 *   out, and the next launch finishes it. `removing/.work/<id>` is a file for
 *   each work folder that would not go yet;
 * - `trashed/<id>`, an empty file saying a chat trashed here is still to be
 *   taken out of the workspace folder, so the copier neither takes it in
 *   again nor sends it;
 * - `trashed-from-folder/<id>/`, made when a chat trashed here is taken
 *   out of the workspace folder, with the files of it only the folder had
 *   (another device's lines never taken in, a version of this device's own
 *   file it did not send), and what was taken in of the chat after its
 *   local copy went: once the chat is back from the Trash, by the
 *   app or by a person, they are put back into it and the chat is sent
 *   whole, and the folder goes; it is dropped a month after it was made. An
 *   empty one is also made for every chat here when the workspace folder
 *   gets its first `workspace.json`, since it has none of them, those
 *   still in `arriving/` moved into `chats/` first;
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
  const chatsDir = path.join(root, "chats");
  return {
    arrivingDir: path.join(root, "arriving"),
    asidesDir: path.join(root, "asides"),
    chatsDir,
    devicesDir: path.join(root, "devices"),
    removingDir: removingBeside(chatsDir),
    root,
    trashedDir: path.join(root, "trashed"),
    trashedFromFolderDir: path.join(root, "trashed-from-folder"),
    removedDir: path.join(root, "removed"),
    unlistedDir: path.join(root, "unlisted"),
  };
}

/**
 * The folders the local copy can have some of a chat in: listed, on its way
 * in, or moved aside or kept when the chat's folder went. Whether a chat a
 * computer purged stays is judged from all of them.
 */
export function copyDirs({
  arrivingDir,
  chatsDir,
  removedDir,
  trashedFromFolderDir,
}: Pick<
  ReturnType<typeof localRecordsLayout>,
  "arrivingDir" | "chatsDir" | "removedDir" | "trashedFromFolderDir"
>): string[] {
  return [chatsDir, arrivingDir, removedDir, trashedFromFolderDir];
}
