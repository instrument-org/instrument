import fs from "node:fs";
import path from "node:path";
import { unique } from "radashi";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { type StoreId } from "../schemas/store-id";
import { absolutePathJoin } from "./absolute-path-join";
import { forgetVideosOf } from "./chat/video-jobs";
import { type Removed } from "./local-records/copier-protocol";
import { installedRecordsCopier } from "./local-records/held-copies";
import { removingBeside } from "./local-records/local-layout";
import {
  type FilesChoice,
  FilesChoiceSchema,
  filesToSettle,
  forgetFilesChoice,
  settleFile,
} from "./kept-files";
import { ownFolder } from "./own-file";
import { pathExists } from "./path-exists";
import { forgetChatPermissions } from "./permissions/rules";
import {
  chatsCopy,
  chatsDir,
  doneLeavingOut,
  forgetChat,
  leaveOut,
} from "./record-folders";
import { writingChatRecords } from "./records/chat-records";
import { parseRecordFileName } from "./records/file-names";
import { forgetOwnLogCursors } from "./records/own-log-cursors";
import { rmrf, toTrashForGood, whileLetGo } from "./trash-folder";
import { getWorkspaceConfig } from "./workspace-config";
import { forgetIndexed } from "./workspace-index";

/** In a chat's `removing/` folder, says its records go to the Trash: nobody could read them, so nobody can say what they were. */
const TO_TRASH = "to-trash";
/** In a chat's `removing/` folder, its records on their way out. */
const RECORDS = "records";
/** In the `removing/` folder, a file for each work folder still to go, saying what is to become of the files in it. */
const WORK = ".work";

const NoteSchema = FilesChoiceSchema.extend({
  /** Whether the whole folder goes to the Trash: nobody could read the chat, so nobody can say what is in it. */
  isWhole: z.boolean().optional(),
});

/**
 * Removes a chat for good by its folder's name: its records from the
 * workspace folder and from this computer, what this computer keeps of it
 * (permissions, location, videos in the making, rows in `workspace.db`), and
 * its work folder. The files it made and handed to the person go where they
 * chose first (`kept-files.ts`). Nothing else removes a folder in the chats
 * folder.
 *
 * A note in `removing/` is made first and goes last, so a removal cut short
 * anywhere is known at the next launch (`namesRemoving`) and each step is
 * safe to run again. Answers `changed`, with the chat as it was, where the
 * workspace folder has more of it than this computer had read, and `later`
 * where the workspace folder can't be reached; throws where something here
 * will not go yet, a file another program holds open. Both leave the note,
 * for another try.
 *
 * Whether the chat may go is the caller's to know (`remove-deleted-chats.ts`).
 */
export async function removeChatFolders(
  name: string,
  { isScratch = false, recordsToTrash = false }: RemovalOptions = {},
): Promise<Removed> {
  const { workFoldersDir } = getWorkspaceConfig();
  return removeFolders(
    name,
    {
      chatsDir: chatsDir(),
      copier: chatsCopy() && (installedRecordsCopier() ?? NO_COPIER),
      doneLeavingOut,
      filesToSettle: (chatId, dir) =>
        isScratch
          ? Promise.resolve({ choice: "trash", files: [] })
          : filesToSettle(chatId, dir),
      forgetFilesChoice,
      forget: async (chat) => {
        await forgetChatPermissions(chat);
        await forgetVideosOf(chat);
        forgetOwnLogCursors(chat);
        forgetChat(chat);
      },
      forgetSessions: forgetIndexed,
      leaveOut,
      refuse: (chat) => writingChatRecords()?.refuse(chat),
      settleFile,
      toTrash: (item) => toTrashForGood(getWorkspaceConfig(), item),
      workFoldersDir,
    },
    { recordsToTrash },
  );
}

interface RemovalOptions {
  /** Whether nobody has seen the chat, so nothing in its work folder was handed to anyone. */
  isScratch?: boolean;
  /** Whether nobody could read the chat, so its records and its whole work folder go to the Trash. */
  recordsToTrash?: boolean;
}

/** What a removal asks of the app on a computer, which a simulated one answers for itself. */
export interface RemovalPlace extends WorkPlace {
  /** Takes a chat out of the workspace folder; none where the chats are read there. */
  copier: { removeForGood(chat: string): Promise<Removed> } | undefined;
  doneLeavingOut(name: string): void;
  filesToSettle(chat: ChatId, dir: string): Promise<FilesChoice>;
  /** Forgets all this computer keeps of a chat beside its folders. */
  forget(chat: ChatId): Promise<void>;
  forgetSessions(sessions: readonly StoreId.Session[]): void;
  leaveOut(name: string): void;
  /** Lets the chat's records go and refuses it writes, until what it answers is called. */
  refuse(chat: ChatId): Promise<() => void> | undefined;
}

/** What finishing with a work folder asks of it. */
interface WorkPlace {
  /** Where the chats are read on this computer. */
  chatsDir: string;
  forgetFilesChoice(name: string): void;
  settleFile: typeof settleFile;
  toTrash(item: AbsolutePath): Promise<void>;
  workFoldersDir: string;
}

/** Stands in for a copier that is not running yet. */
const NO_COPIER: NonNullable<RemovalPlace["copier"]> = {
  removeForGood: () => Promise.resolve("later"),
};

/** {@link removeChatFolders}, on the computer `place` is. */
export async function removeFolders(
  name: string,
  place: RemovalPlace,
  { recordsToTrash = false }: Pick<RemovalOptions, "recordsToTrash"> = {},
): Promise<Removed> {
  const chat = ChatIdSchema.safeParse(name);
  const removingAll = removingBeside(place.chatsDir);
  const removing = AbsolutePathSchema.parse(path.join(removingAll, name));
  // Its records let go, and nothing more is written to them: an append
  // landing after the folder went would make it again.
  const release = chat.success ? await place.refuse(chat.data) : undefined;
  try {
    await fs.promises.mkdir(removing, { recursive: true });
    if (recordsToTrash) {
      await fs.promises.writeFile(path.join(removing, TO_TRASH), "");
    }
    place.leaveOut(name);
    if (chat.success && place.copier) {
      const removed = await place.copier.removeForGood(name);
      if (removed === "changed") {
        await fs.promises.rm(removing, { force: true, recursive: true });
        place.doneLeavingOut(name);
      }
      if (removed !== "gone") {
        return removed;
      }
    }
    const records = AbsolutePathSchema.parse(path.join(place.chatsDir, name));
    const leaving = absolutePathJoin(removing, RECORDS);
    const isWhole = await pathExists(absolutePathJoin(removing, TO_TRASH));
    // While its records are here, which say which files it handed over.
    await noteWorkFolder(
      name,
      chat.success && !isWhole
        ? await place.filesToSettle(chat.data, records)
        : { choice: "trash", files: [], isWhole },
      place,
    );
    const sessions = unique([
      ...(await sessionsIn(records)),
      ...(await sessionsIn(leaving)),
    ]);
    if (await pathExists(records)) {
      if (isWhole) {
        await place.toTrash(records);
      } else {
        // In one step, so no half of it is ever read as a chat.
        await rmrf(leaving);
        await whileLetGo(records, () => fs.promises.rename(records, leaving));
      }
    }
    await rmrf(leaving);
    if (chat.success) {
      await place.forget(chat.data);
    }
    place.forgetSessions(sessions);
    await finishWorkFolder(name, place);
    await fs.promises.rm(removing, { force: true, recursive: true });
    place.doneLeavingOut(name);
    return "gone";
  } finally {
    release?.();
  }
}

/** Notes what is to become of a chat's work folder and files, unless a try cut short did. */
async function noteWorkFolder(
  name: string,
  note: z.output<typeof NoteSchema>,
  place: Pick<WorkPlace, "chatsDir">,
): Promise<void> {
  const dir = path.join(removingBeside(place.chatsDir), WORK);
  const file = path.join(dir, `${name}.json`);
  if (await pathExists(AbsolutePathSchema.parse(file))) {
    return;
  }
  await fs.promises.mkdir(dir, { recursive: true });
  // Whole or not there: one cut short would lose which files were chosen.
  const writing = path.join(dir, `.${name}`);
  await fs.promises.writeFile(writing, JSON.stringify(note));
  await fs.promises.rename(writing, file);
}

/** The chats, by folder name, whose removal was cut short. */
export async function namesRemoving(): Promise<string[]> {
  return (await namesIn(removingDir())).filter((name) => !name.startsWith("."));
}

/**
 * Tries again at each removed chat's work folder that would not go, or whose
 * files would not. A chat that has come back since, with a message another
 * computer had, works in its folder again and keeps it.
 */
export async function finishWorkFolders(
  isBack: (name: string) => boolean,
): Promise<void> {
  const { workFoldersDir } = getWorkspaceConfig();
  const place = {
    chatsDir: chatsDir(),
    forgetFilesChoice,
    settleFile,
    toTrash: (item: AbsolutePath) => toTrashForGood(getWorkspaceConfig(), item),
    workFoldersDir,
  };
  for (const file of await namesIn(path.join(removingDir(), WORK))) {
    if (file.startsWith(".")) {
      continue;
    }
    const name = path.basename(file, ".json");
    if (isBack(name)) {
      await fs.promises.rm(path.join(removingDir(), WORK, file), {
        force: true,
      });
      forgetFilesChoice(name);
    } else {
      await finishWorkFolder(name, place);
    }
  }
}

/** The removed chats whose work folder this launch has said would not go. */
const saidStuck = new Set<string>();

/**
 * Does with the files a removed chat made what is noted for it, then deletes
 * its work folder: the rest of what is in there is the agent's scratch. What
 * would not go yet stays noted, for the next try. A folder reached through a
 * link is not the chat's: the app removes as itself, outside every sandbox,
 * and a program the agent ran can put a link at any name in the work folders.
 */
async function finishWorkFolder(name: string, place: WorkPlace): Promise<void> {
  const file = path.join(removingBeside(place.chatsDir), WORK, `${name}.json`);
  const note = NoteSchema.safeParse(
    await fs.promises.readFile(file, "utf8").then(JSON.parse, () => undefined),
  ).data;
  const work = AbsolutePathSchema.parse(path.join(place.workFoldersDir, name));
  try {
    for (const each of note?.files ?? []) {
      await place.settleFile({ choice: note?.choice ?? "trash" }, each);
    }
    if ((await pathExists(work)) && isOwn(work, place)) {
      if (note?.isWhole) {
        // Installed again whenever it is wanted, and on Windows the Trash
        // will not take the hard links pnpm makes in it.
        await rmrf(absolutePathJoin(work, "node_modules"));
      }
      await (note?.isWhole && (await hasFile(work))
        ? place.toTrash(work)
        : rmrf(work));
    }
    await fs.promises.rm(file, { force: true });
    place.forgetFilesChoice(name);
    saidStuck.delete(name);
  } catch (error) {
    if (!saidStuck.has(name)) {
      saidStuck.add(name);
      getWorkspaceConfig().captureException(
        new Error("A removed chat's work folder or files would not go yet", {
          cause: error,
        }),
      );
    }
  }
}

function isOwn(
  work: string,
  { workFoldersDir }: Pick<WorkPlace, "workFoldersDir">,
): boolean {
  try {
    ownFolder({ dir: work, folder: path.dirname(workFoldersDir) });
    return true;
  } catch {
    return false;
  }
}

/** Whether a folder has anything in it but folders. */
async function hasFile(dir: AbsolutePath): Promise<boolean> {
  for await (const entry of await fs.promises.opendir(dir, {
    recursive: true,
  })) {
    if (!entry.isDirectory()) {
      return true;
    }
  }
  return false;
}

/** Every session with a log in a chat's folder: the chat's own and its tasks'. */
async function sessionsIn(dir: string): Promise<StoreId.Session[]> {
  return unique(
    (await namesIn(dir)).flatMap((name) => {
      const parsed = parseRecordFileName(name);
      return parsed?.kind === "log" ? [parsed.session] : [];
    }),
  );
}

function removingDir(): string {
  return removingBeside(chatsDir());
}

async function namesIn(dir: string): Promise<string[]> {
  return fs.promises.readdir(dir).catch(() => []);
}
