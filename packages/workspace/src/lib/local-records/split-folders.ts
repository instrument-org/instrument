import fs from "node:fs";
import path from "node:path";

import { isFolderCopyName } from "../records/file-names";
import { placeholderOf } from "../workspace-files";

/**
 * The other halves of a split workspace folder. Where two computers each make
 * a folder of one name before either has the other's, some sync services keep
 * both and give one another name: iCloud for Windows made `(1).instrument`
 * beside `.instrument`. Which of the two the other computers have under the
 * plain name is not known here, and it can be the renamed one, so nothing in
 * either is moved, renamed or removed: moving a chat out of what is another
 * computer's `.instrument/` would delete it there. The copier reads both, and
 * sends this device's own files to both.
 */
export interface SplitFolder {
  /** Its `chats/`, where it has or can have one. */
  chatsDir?: string;
  /** Its `devices/`, where it has or can have one. */
  devicesDir?: string;
  /** Its path from the folder `.instrument/` is in, which its rows are kept under. */
  name: string;
  /** The workspace's record that has to be there for anything to be read as removed or sent. */
  workspaceRecord: string;
}

/**
 * Every other half beside or in `folderDataDir`: a second `.instrument/`,
 * once it has a workspace's record (one still arriving is left alone), and a
 * second `chats/` or `devices/` in the plain one.
 */
export async function splitFoldersOf(
  folderDataDir: string,
): Promise<SplitFolder[]> {
  const parent = path.dirname(folderDataDir);
  const plain = path.basename(folderDataDir);
  const beside = (await foldersIn(parent))
    .filter((name) => isFolderCopyName(name, plain))
    .map((name) => ({
      chatsDir: path.join(parent, name, "chats"),
      devicesDir: path.join(parent, name, "devices"),
      name,
      workspaceRecord: path.join(parent, name, "workspace.json"),
    }))
    .filter(({ workspaceRecord }) =>
      [workspaceRecord, placeholderOf(workspaceRecord)].some((file) =>
        fs.existsSync(file),
      ),
    );
  const inside = (await foldersIn(folderDataDir)).flatMap<SplitFolder>(
    (name) => {
      const half = {
        name: `${plain}/${name}`,
        workspaceRecord: path.join(folderDataDir, "workspace.json"),
      };
      const dir = path.join(folderDataDir, name);
      return isFolderCopyName(name, "chats")
        ? [{ ...half, chatsDir: dir }]
        : isFolderCopyName(name, "devices")
          ? [{ ...half, devicesDir: dir }]
          : [];
    },
  );
  return [...beside, ...inside];
}

async function foldersIn(dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}
