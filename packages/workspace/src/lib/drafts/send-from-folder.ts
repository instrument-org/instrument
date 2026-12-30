import fs from "node:fs";
import path from "node:path";

import { type FileUpload } from "../../schemas/file-upload";
import { AbsolutePathSchema } from "../../schemas/paths";
import { getMimeType } from "../get-mime-type";
import { removeFolderLeftEmpty } from "../system-clutter";
import { isDraftFileName } from "./draft-file";
import {
  draftFolderItems,
  findDraft,
  isUnfinishedName,
  namedByOtherDrafts,
} from "./draft-folder";

/** What a message is sent with besides its words. */
interface Sending {
  files: FileUpload.Type[];
  folders: { path: string }[];
}

/**
 * What of a draft's folder a message carried, entry by entry, as the send
 * read it: each file, those inside a folder it sent included, and each
 * folder, innermost first. Only these are taken out once the draft is
 * finished; anything else is not the send's to delete.
 */
export interface SentFromDraft {
  files: string[];
  folders: string[];
}

/**
 * What a message from a draft is sent with: what the window handed over,
 * and everything in the draft's folder as it is now, read at the moment of
 * sending. The folder is what goes with the message, and a file that lands
 * there a beat before Send may not have reached the window yet, so the
 * window's list is never the whole of it.
 *
 * A file the window already sends by its path is not added twice, and
 * neither is a paste the window sends as bytes whose write has landed in the
 * folder: the same bytes, not merely the same name, since a file dropped in
 * can share a name with a paste. A file in the folder that only the window
 * names, since its name reads as the system's (`.env`), goes as well: the
 * person saw it in the box they sent. `sent` is what of the folder went, for
 * {@link removeSentFromDraft} to take out once the draft is finished,
 * leaving what another draft in a folder they share still names.
 */
export async function withDraftFolder({
  files,
  folders,
  fromDraft,
  rootDir,
}: Partial<Sending> & {
  fromDraft: string | undefined;
  rootDir: string;
}): Promise<Sending & { sent: SentFromDraft }> {
  const sent: SentFromDraft = { files: [], folders: [] };
  const entry =
    fromDraft === undefined ? undefined : await findDraft(rootDir, fromDraft);
  if (entry === undefined) {
    return { files: files ?? [], folders: folders ?? [], sent };
  }
  // What the window says of a file in the folder is as old as its chip; the
  // folder as read now is what goes, so its own entries are read here
  // instead, and one that has left the folder is not sent.
  const inFolder = (at: string) => path.dirname(at) === entry.dir;
  const given = {
    files: (files ?? []).filter(
      (file) => !("path" in file && inFolder(file.path)),
    ),
    folders: (folders ?? []).filter((folder) => !inFolder(folder.path)),
  };
  const shared = namedByOtherDrafts(entry.dir, entry.draft.id);
  const byPath = new Set([
    ...given.files.flatMap((file) => ("path" in file ? [file.path] : [])),
    ...given.folders.map((folder) => folder.path),
  ]);
  const pasted = given.files.flatMap((file) =>
    "content" in file ? [Buffer.from(file.content, "base64")] : [],
  );
  const added: Sending = { files: [], folders: [] };
  const goes = (item: { kind: "file" | "folder"; path: string }) => {
    if (shared.has(item.path)) {
      return;
    }
    if (item.kind === "folder") {
      const inside = entriesUnder(item.path);
      sent.files.push(...inside.files);
      sent.folders.push(...inside.folders, item.path);
    } else {
      sent.files.push(item.path);
    }
  };
  const items = draftFolderItems(entry);
  const read = new Set(items.map((item) => item.path));
  const shown = (files ?? []).flatMap((file) => {
    if (!("path" in file) || !inFolder(file.path) || read.has(file.path)) {
      return [];
    }
    const name = path.basename(file.path);
    return isDraftFileName(name) ||
      isUnfinishedName(name) ||
      shared.has(path.join(fs.realpathSync(entry.dir), name))
      ? []
      : [{ kind: "file" as const, path: file.path }];
  });
  for (const item of [...items, ...shown]) {
    if (byPath.has(item.path)) {
      goes(item);
      continue;
    }
    if (item.kind === "folder") {
      added.folders.push({ path: item.path });
      goes(item);
      continue;
    }
    let size: number;
    try {
      size = fs.statSync(item.path).size;
    } catch {
      // Gone since the listing: nothing to send.
      continue;
    }
    let sameBytes = -1;
    for (const [index, bytes] of pasted.entries()) {
      if (bytes.byteLength === size && (await sameAs(item.path, bytes))) {
        sameBytes = index;
        break;
      }
    }
    if (sameBytes !== -1) {
      // The window sends this paste as its bytes; each counts once.
      pasted.splice(sameBytes, 1);
      goes(item);
      continue;
    }
    added.files.push({
      filename: path.basename(item.path),
      mimeType: getMimeType(item.path),
      path: AbsolutePathSchema.parse(item.path),
      size,
    });
    goes(item);
  }
  return {
    files: [...given.files, ...added.files],
    folders: [...given.folders, ...added.folders],
    sent,
  };
}

/**
 * Takes what a message carried out of its draft's folder, once the draft is
 * finished: the chat has its own copy of each, so sending moved them. Only what the send read goes, file by file, and a folder only once
 * that leaves it empty, so whatever arrived after the send read the folder,
 * inside a folder it sent too, stays for the draft's removal to move to the
 * Trash. Answers what could not be taken out, which stays as well.
 */
export function removeSentFromDraft(sent: SentFromDraft): string[] {
  const stuck: string[] = [];
  for (const file of sent.files) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      stuck.push(file);
    }
  }
  for (const folder of sent.folders) {
    // Something the send did not carry, still in it, keeps it.
    removeFolderLeftEmpty(folder);
  }
  return stuck;
}

/** Whether the file at `target` holds exactly `bytes`. */
async function sameAs(target: string, bytes: Buffer): Promise<boolean> {
  try {
    return (await fs.promises.readFile(target)).equals(bytes);
  } catch {
    return false;
  }
}

/**
 * Every file under a folder, links as files and never followed, and every
 * folder under it, innermost first.
 */
function entriesUnder(dir: string): SentFromDraft {
  const found: SentFromDraft = { files: [], folders: [] };
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const inside = entriesUnder(at);
      found.files.push(...inside.files);
      found.folders.push(...inside.folders, at);
    } else {
      found.files.push(at);
    }
  }
  return found;
}
