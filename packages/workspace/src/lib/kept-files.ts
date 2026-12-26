import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { type ChatId } from "../schemas/chat-id";
import { removingBeside } from "./local-records/local-layout";
import { handedInWorkFolder, MadeFileSchema, stampOf } from "./made-files";
import { freeEntryName } from "./move-entry";
import { ownFolder } from "./own-file";
import { chatsDir } from "./record-folders";
import { toTrashForGood } from "./trash-folder";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * What becomes of the files a deleted chat made (`made-files.ts`), by what
 * the person chose as they deleted it. The choice is kept beside the chats
 * folder until the chat is removed, however long that is and whatever quits
 * meanwhile, and nothing of the files changes before, so undoing the delete
 * has nothing to bring back.
 */
export const FilesChoiceSchema = z.object({
  /**
   * `trash`: each goes to the system Trash. `keep`: one in a folder of the
   * person's is left where it is, and one only in the work folder moves to
   * the Downloads folder.
   */
  choice: z.enum(["keep", "trash"]),
  /** The files the person was shown, as they were. */
  files: z.array(
    MadeFileSchema.pick({ isInWorkFolder: true, path: true, stamp: true }),
  ),
});

export type FilesChoice = z.output<typeof FilesChoiceSchema>;

/** In the `removing/` folder, a file for each deleted chat the person chose for. */
export const CHOICES = ".files";

/** Keeps what the person chose for a chat's files, or forgets an earlier choice where they were asked nothing. */
export async function keepFilesChoice(
  chat: ChatId,
  choice: FilesChoice | undefined,
): Promise<void> {
  const file = choiceFile(chat);
  if (choice === undefined || choice.files.length === 0) {
    await fs.promises.rm(file, { force: true });
    return;
  }
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(
    file,
    JSON.stringify(FilesChoiceSchema.parse(choice)),
  );
}

/** Forgets what was chosen for a chat's files: it is back, or gone. In this tick, so never over a choice made after it. */
export function forgetFilesChoice(chat: string): void {
  fs.rmSync(choiceFile(chat), { force: true });
}

/**
 * What is to become of a chat's files as it is removed: what the person
 * chose, or, for files nobody was asked about (the chat was deleted on
 * another computer), the Trash for each one its work folder has. `dir` has
 * the chat's records.
 */
export async function filesToSettle(
  chat: ChatId,
  dir: string,
): Promise<FilesChoice> {
  const chosen = await readChoice(choiceFile(chat));
  return (
    chosen ?? { choice: "trash", files: await handedInWorkFolder(chat, dir) }
  );
}

/**
 * Does with one file what was chosen for it, each time as if for the first:
 * a file gone is done with, and so is one of the person's folders that is
 * not as they were shown it, which stays. Throws where it can't be done yet.
 */
export async function settleFile(
  { choice }: Pick<FilesChoice, "choice">,
  { isInWorkFolder, path: file, stamp }: FilesChoice["files"][number],
): Promise<void> {
  const config = getWorkspaceConfig();
  const stats = await fs.promises.lstat(file).catch(() => undefined);
  if (stats === undefined) {
    return;
  }
  if (!isInWorkFolder) {
    if (choice === "trash" && stampOf(stats) === stamp) {
      await toTrashForGood(config, file);
    }
    return;
  }
  // The app acts as itself, outside every sandbox, and a program the agent
  // ran can put a link at any name in the work folders. What is behind one is
  // not the chat's.
  try {
    ownFolder({
      dir: path.dirname(file),
      folder: path.dirname(config.workFoldersDir),
    });
  } catch {
    return;
  }
  if (choice === "trash" || config.downloadsDir === undefined) {
    await toTrashForGood(config, file);
    return;
  }
  await fs.promises.mkdir(config.downloadsDir, { recursive: true });
  await move(file, config.downloadsDir);
}

/** Moves a file or folder into `dir`, under a free name where its own is taken. */
async function move(from: string, dir: string): Promise<void> {
  const to = path.join(dir, freeEntryName(dir, path.basename(from)));
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "EXDEV")
    ) {
      throw error;
    }
    // On another volume: there whole before it goes from here.
    const copying = path.join(dir, `.${path.basename(to)}.copying`);
    await fs.promises.rm(copying, { force: true, recursive: true });
    await fs.promises.cp(from, copying, {
      recursive: true,
      verbatimSymlinks: true,
    });
    await fs.promises.rename(copying, to);
    await fs.promises.rm(from, { force: true, recursive: true });
  }
}

/** What was chosen, read from a file that says so; none where there is none or it cannot be read. */
export async function readChoice(
  file: string,
): Promise<FilesChoice | undefined> {
  try {
    return FilesChoiceSchema.parse(
      JSON.parse(await fs.promises.readFile(file, "utf8")),
    );
    // oxlint-disable-next-line studio/no-read-error-as-missing -- the files then go as ones nobody was asked about do
  } catch {
    return undefined;
  }
}

function choiceFile(chat: string): string {
  return path.join(removingBeside(chatsDir()), CHOICES, `${chat}.json`);
}
