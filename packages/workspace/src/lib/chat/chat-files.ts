import { cloudFolderOf } from "@instrument-org/shared";
import os from "node:os";
import nodePath from "node:path";
import { parallel } from "radashi";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type AbsolutePath } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { cacheByChatGeneration } from "../chat-generation";
import { pathExists } from "../path-exists";
import { chatAttachmentsDir, getDownloadsDir } from "../chat-dir-utils";
import { chatDir, sessionOfChat } from "../record-folders";
import { workDir } from "../work-dir";
import { workspacePlaces } from "../workspace-places";
import { foldersOfFiles } from "./file-folders";
import { projectFolderPaths } from "./folder-reach";
import { outputFolderPath } from "./output-folder";
import { projectPrimaryFolders } from "./projects";
import {
  resolvePlaces,
  resolveWorkspaceFilePaths,
} from "../resolve-workspace-file-path";
import { listChatIds } from "./chat-records";
import { type Workspace } from "../workspace";
import { chatDigest } from "./chats";
import { type NamedFile } from "./named-files";

/** How many chats' files are looked up at once. */
const LOOKUP_LIMIT = 8;

const ChatFileSchema = z.object({
  /** When a reply last handed it over, or a message sent it, in ms. */
  at: z.number(),
  /** The computer that has it, by name, where it is in a folder only that computer has. */
  computer: z.string().optional(),
  /** The folder it goes under with others of the chat's files (`foldersOfFiles`), spelled as the chat does and ending in a slash. */
  folder: z.object({ hostPath: z.string(), path: z.string() }).optional(),
  /** Where it is on this computer; null where the path has no place here. */
  hostPath: z.string().nullable(),
  /** Whether there is a file or folder there now. */
  isHere: z.boolean(),
  /** The message that last named it. */
  messageId: StoreId.MessageSchema,
  /** The path as the message has it, a folder's ending in a slash. */
  path: z.string(),
  /** Which version of it the chat is on, once there is more than one. */
  version: z.number().optional(),
});

export const ChatFilesSchema = z.object({
  /** The web pages the replies linked to by name, the newest first. */
  links: z
    .object({ at: z.number(), name: z.string(), url: z.string() })
    .array(),
  /** What the replies handed over, the newest first. */
  made: ChatFileSchema.array(),
  /** What the person sent, the newest first, but for what the replies handed back. */
  sent: ChatFileSchema.array(),
});

type ChatFile = z.output<typeof ChatFileSchema>;

/** A chat's files, as its row counts them, with where each is now. */
export async function filesOfChat(
  workspace: Workspace,
  chatId: ChatId,
): Promise<z.output<typeof ChatFilesSchema>> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return { links: [], made: [], sent: [] };
  }
  const digest = await chatDigest(workspace, chatId, sessionId);
  if (!digest) {
    throw new Error("The chat's records could not be read");
  }
  const { made, sent } = digest.files;
  const located = await locate(chatId, [...made, ...sent]);
  const folders = foldersOfFiles(
    [...located].map(([path, { hostPath }]) => ({ hostPath, path })),
    await generalFolders(chatId),
  );
  const placed = (files: readonly NamedFile[]) =>
    files.map((file): ChatFile => {
      const folder = folders.get(file.path);
      return {
        ...file,
        ...(located.get(file.path) ?? { hostPath: null, isHere: false }),
        ...(folder !== undefined && { folder }),
      };
    });
  return { links: digest.links, made: placed(made), sent: placed(sent) };
}

/**
 * Where the files each chat's replies handed over go on this computer, kept
 * until its records or a project's folder move, since finding them reads what
 * the chat was told of the computers it ran on. Whether a file is still there
 * is asked each time.
 */
let handedOverPlaces = cacheByChatGeneration<(AbsolutePath | null)[]>();
/** The projects' folders `handedOverPlaces` were found with. */
let placesFoundWith: string | undefined;

export const HandedOverFileSchema = z.object({
  chatId: ChatIdSchema,
  hostPath: z.string(),
  /** When the chat last replied, in ms. */
  repliedAt: z.number(),
});

/**
 * Every file any chat's replies handed over that is on this computer now,
 * once per chat that did, read from what each chat's row is made from.
 */
export async function filesHandedOver(
  workspace: Workspace,
): Promise<z.output<typeof HandedOverFileSchema>[]> {
  const projectFolders = JSON.stringify([...(await projectPrimaryFolders())]);
  if (projectFolders !== placesFoundWith) {
    handedOverPlaces = cacheByChatGeneration();
    placesFoundWith = projectFolders;
  }
  const placesOf = handedOverPlaces;
  const perChat = await parallel(
    { limit: LOOKUP_LIMIT },
    listChatIds(),
    async (chatId) => {
      const sessionId = sessionOfChat(chatId);
      const digest =
        sessionId && (await chatDigest(workspace, chatId, sessionId));
      const files = (digest?.files.made ?? [])
        .map((file) => file.path)
        .filter((path) => !path.endsWith("/"));
      if (!digest || files.length === 0) {
        return [];
      }
      const hostPaths = await placesOf(chatId, sessionId, async () => [
        ...(
          await resolveWorkspaceFilePaths({ chatId, filePaths: files })
        ).values(),
      ]);
      const here = await Promise.all(
        hostPaths.map(async (hostPath) =>
          hostPath !== null && (await pathExists(hostPath)) ? [hostPath] : [],
        ),
      );
      const places = new Set(here.flat());
      return [...places].map((hostPath) => ({
        chatId,
        hostPath,
        repliedAt: digest.lastReplyAt ?? 0,
      }));
    },
  );
  return perChat.flat().toSorted((a, b) => b.repliedAt - a.repliedAt);
}

/**
 * Whether a folder is one things of every kind are in, so that being in it
 * says nothing about a file: the home folder, the workspace and what is
 * straight in either (Documents, Files), a cloud drive's own folder, a
 * project's, the chat's work folder and where its attachments and finished
 * work go, and every folder above one of these.
 */
async function generalFolders(
  chatId: ChatId,
): Promise<(dir: string) => boolean> {
  const { rootDir } = workspacePlaces();
  const home = os.homedir();
  const attachments = chatAttachmentsDir(chatDir(chatId));
  const roots = [
    home,
    rootDir,
    workDir(chatId),
    getDownloadsDir(workDir(chatId)),
    attachments,
    outputFolderPath(),
    ...(await projectFolderPaths(chatId)).paths,
    ...(await projectPrimaryFolders()).values(),
  ];
  return (dir) =>
    dir === nodePath.dirname(dir) ||
    // `attachments` has a folder for each message, named by its id.
    [attachments, home, rootDir].includes(nodePath.dirname(dir)) ||
    cloudFolderOf(dir)?.below.length === 0 ||
    roots.some((root) => root === dir || root.startsWith(dir + nodePath.sep));
}

/** Where each path is on this computer now, or which computer has it. */
async function locate(
  chatId: ChatId,
  named: readonly { path: string }[],
): Promise<Map<string, Pick<ChatFile, "computer" | "hostPath" | "isHere">>> {
  const paths = [...new Set(named.map(({ path }) => path))];
  // A folder's place is asked for without the slash that marks it.
  const bare = new Map(paths.map((path) => [path, path.replace(/\/$/, "")]));
  const filePaths = [...new Set(bare.values())];
  const places = await resolvePlaces({ chatId, filePaths });
  return new Map(
    await Promise.all(
      [...bare].map(async ([path, asked]) => {
        const { here: hostPath = null, on: computer } = places.get(asked) ?? {};
        const isHere = hostPath !== null && (await pathExists(hostPath));
        return [
          path,
          { hostPath, isHere, ...(computer !== undefined && { computer }) },
        ] as const;
      }),
    ),
  );
}
