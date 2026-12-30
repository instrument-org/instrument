import fs from "node:fs";
import path from "node:path";
import { unique } from "radashi";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { type StoreId } from "../schemas/store-id";
import { absolutePathJoin } from "./absolute-path-join";
import { forgetVideosOf } from "./chat/video-jobs";
import { type Removed } from "./local-records/copier-protocol";
import { installedRecordsCopier } from "./local-records/held-copies";
import { removingBeside } from "./local-records/local-layout";
import { ownFolder } from "./own-file";
import { pathExists } from "./path-exists";
import { type PersonData } from "./person-data";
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
import { report } from "./reporter";
import { rmrf, toTrash as moveToTrash, whileLetGo } from "./trash-folder";
import { forgetIndexed, forgetMessages } from "./workspace-index";
import { workspacePlaces } from "./workspace-places";
import { type WorkspaceTrash } from "./workspace-trash";

/** In a chat's `removing/` folder, says its records go to the Trash: nobody could read them, so nobody can say what they were. */
const TO_TRASH = "to-trash";
/** In a chat's `removing/` folder, its records on their way out. */
const RECORDS = "records";
/** In the `removing/` folder, a file named for each work folder still to go, with {@link TO_TRASH} in it for one that goes to the Trash. */
const WORK = ".work";

/** What a chat's removal asks of the app beyond the workspace's own files. */
export interface RemovalServices {
  personData: Pick<PersonData, "onChatRemoved">;
  trash: Pick<WorkspaceTrash, "move">;
}

/**
 * Removes a chat for good by its folder's name: its records from the
 * workspace folder and from this computer, what this computer keeps of it
 * (permissions, location, videos in the making, rows in `workspace.db`, what
 * was said in it included), and its work folder. Files in the person's own folders are theirs, whoever made
 * them, and stay. Nothing else removes a folder in the chats folder.
 *
 * A note in `removing/` is made first and goes last, so a removal cut short
 * anywhere is known at the next launch (`namesRemoving`) and each step is
 * safe to run again. Answers `changed`, with the chat as it was, where the
 * workspace folder has more of it than this computer had read, or `stays`
 * says something keeps it, and `later`
 * where the workspace folder can't be reached; throws where something here
 * will not go yet, a file another program holds open. Both leave the note,
 * for another try.
 *
 * Whether the chat may go is the caller's to know (`remove-deleted-chats.ts`).
 */
export async function removeChatFolders(
  name: string,
  services: RemovalServices,
  options: RemovalOptions = {},
): Promise<Removed> {
  return removeFolders(
    name,
    {
      copier: chatsCopy() && (installedRecordsCopier() ?? NO_COPIER),
      doneLeavingOut,
      forget: async (chat) => {
        await forgetChatPermissions(chat);
        await forgetVideosOf(chat);
        forgetOwnLogCursors(chat);
        forgetChat(chat);
        // After the index forgets the chat, so a digest still being read adds
        // none of its words again (`chatDigest`).
        await forgetMessages(chat);
      },
      forgetSessions: forgetIndexed,
      leaveOut,
      onRemoved: async (chat) => {
        await services.personData.onChatRemoved?.(chat);
      },
      refuse: (chat) => writingChatRecords()?.refuse(chat),
      ...workPlace(services),
    },
    options,
  );
}

interface RemovalOptions {
  /**
   * Whether the chat has something here that keeps it, or nothing where that
   * cannot be read yet. Asked once the copier leaves the chat alone, since a
   * message can come in between the caller's own look and the note.
   */
  stays?: () => Promise<boolean | undefined>;
  /** Whether nobody could read the chat, so nobody can say what is in it, and its folders go to the Trash. */
  toTrash?: boolean;
}

/** What a removal asks of the app on a computer, which a simulated one answers for itself. */
export interface RemovalPlace extends WorkPlace {
  /** Takes a chat out of the workspace folder; none where the chats are read there. */
  copier:
    | {
        /** Answers once the copier has done all it had begun with the chat. */
        lookAt(chat: string): Promise<unknown>;
        /** With `toTrash`, puts in the local copy first what only the workspace folder has of the chat. */
        removeForGood(chat: string, toTrash: boolean): Promise<Removed>;
      }
    | undefined;
  doneLeavingOut(name: string): void;
  /** Forgets all this computer keeps of a chat beside its folders. */
  forget(chat: ChatId): Promise<void>;
  forgetSessions(sessions: readonly StoreId.Session[]): void;
  leaveOut(name: string): void;
  /** Takes away what the app keeps elsewhere that leads to the chat. */
  onRemoved(chat: ChatId): Promise<void>;
  /** Lets the chat's records go and refuses it writes, until what it answers is called. */
  refuse(chat: ChatId): Promise<() => void> | undefined;
}

/** What finishing with a work folder asks of it. */
interface WorkPlace {
  /** Where the chats are read on this computer. */
  chatsDir: string;
  toTrash(item: AbsolutePath): Promise<void>;
  workFoldersDir: string;
}

/** Where this computer has the chats' folders, and how one goes to its Trash. */
function workPlace({ trash }: Pick<RemovalServices, "trash">): WorkPlace {
  return {
    chatsDir: chatsDir(),
    toTrash: async (item) => {
      await moveToTrash(trash, item);
    },
    workFoldersDir: workspacePlaces().workFoldersDir,
  };
}

/** Stands in for a copier that is not running yet. */
const NO_COPIER: NonNullable<RemovalPlace["copier"]> = {
  lookAt: () => Promise.resolve(),
  removeForGood: () => Promise.resolve("later"),
};

/** {@link removeChatFolders}, on the computer `place` is. */
export async function removeFolders(
  name: string,
  place: RemovalPlace,
  { stays, toTrash = false }: RemovalOptions = {},
): Promise<Removed> {
  const chat = ChatIdSchema.safeParse(name);
  const removingAll = removingBeside(place.chatsDir);
  const removing = AbsolutePathSchema.parse(path.join(removingAll, name));
  // Its records let go, and nothing more is written to them: an append
  // landing after the folder went would make it again.
  const release = chat.success ? await place.refuse(chat.data) : undefined;
  try {
    await fs.promises.mkdir(removing, { recursive: true });
    if (toTrash) {
      await fs.promises.writeFile(path.join(removing, TO_TRASH), "");
    }
    const goesToTrash = await pathExists(absolutePathJoin(removing, TO_TRASH));
    place.leaveOut(name);
    if (chat.success && place.copier) {
      let doesStay: boolean | undefined = false;
      if (stays) {
        await place.copier.lookAt(name);
        doesStay = await stays();
      }
      if (doesStay === undefined) {
        return "later";
      }
      const removed = doesStay
        ? "changed"
        : await place.copier.removeForGood(name, goesToTrash);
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
    await noteWorkFolder(name, goesToTrash, place);
    const sessions = unique([
      ...(await sessionsIn(records)),
      ...(await sessionsIn(leaving)),
    ]);
    if (await pathExists(records)) {
      if (goesToTrash) {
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
    if (chat.success) {
      await place.onRemoved(chat.data);
    }
    await fs.promises.rm(removing, { force: true, recursive: true });
    place.doneLeavingOut(name);
    return "gone";
  } finally {
    release?.();
  }
}

/** Notes that a chat's work folder is still to go. */
async function noteWorkFolder(
  name: string,
  goesToTrash: boolean,
  place: Pick<WorkPlace, "chatsDir">,
): Promise<void> {
  const dir = path.join(removingBeside(place.chatsDir), WORK);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(
    path.join(dir, name),
    goesToTrash ? TO_TRASH : "",
  );
}

/** The chats, by folder name, whose removal was cut short. */
export async function namesRemoving(): Promise<string[]> {
  return (await namesIn(removingDir())).filter((name) => !name.startsWith("."));
}

/**
 * Tries again at each removed chat's work folder that would not go. A chat that
 * has come back since, with a message another computer had, works in its folder
 * again and keeps it.
 */
export async function finishWorkFolders(
  isBack: (name: string) => boolean,
  services: Pick<RemovalServices, "trash">,
): Promise<void> {
  const place = workPlace(services);
  for (const name of await namesIn(path.join(removingDir(), WORK))) {
    if (isBack(name)) {
      await fs.promises.rm(path.join(removingDir(), WORK, name), {
        force: true,
      });
    } else {
      await finishWorkFolder(name, place);
    }
  }
}

/** The removed chats whose work folder this launch has said would not go. */
const saidStuck = new Set<string>();

/**
 * Deletes a removed chat's work folder. One that would not go yet, with a
 * file in it held open, stays noted for the next try. A folder reached
 * through a link is not the chat's: the app removes as itself, outside every
 * sandbox, and a program the agent ran can put a link at any name in the work
 * folders.
 */
async function finishWorkFolder(name: string, place: WorkPlace): Promise<void> {
  const note = path.join(removingBeside(place.chatsDir), WORK, name);
  const work = AbsolutePathSchema.parse(path.join(place.workFoldersDir, name));
  try {
    const goesToTrash = (await fs.promises.readFile(note, "utf8")) === TO_TRASH;
    if ((await pathExists(work)) && isOwn(work, place)) {
      if (goesToTrash) {
        // Installed again whenever it is wanted, and on Windows the Trash
        // will not take the hard links pnpm makes in it.
        await rmrf(absolutePathJoin(work, "node_modules"));
      }
      await (goesToTrash && (await hasFile(work))
        ? place.toTrash(work)
        : rmrf(work));
    }
    await fs.promises.rm(note, { force: true });
    saidStuck.delete(name);
  } catch (error) {
    if (!saidStuck.has(name)) {
      saidStuck.add(name);
      report(
        new Error("A removed chat's work folder would not go yet", {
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

/** What is in a folder, nothing where it is not there. */
export async function namesIn(dir: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(dir);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}
