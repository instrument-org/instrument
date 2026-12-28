import { parallel } from "radashi";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type AbsolutePath } from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { cacheByChatGeneration } from "../chat-generation";
import { ChatReads } from "../chat-reads";
import { pathExists } from "../path-exists";
import { pathsNamedInMessage } from "../paths-named-in-message";
import { sessionOfChat } from "../record-folders";
import {
  computersHolding,
  resolveWorkspaceFilePaths,
} from "../resolve-workspace-file-path";
import { listChatIds } from "./chat-records";
import { chatDigest } from "./chats";

/** How many chats' files are looked up at once. */
const LOOKUP_LIMIT = 8;

const ChatFileSchema = z.object({
  /** When a reply last handed it over, or a message sent it, in ms. */
  at: z.number(),
  /** The computer that has it, by name, where it is in a folder only that computer has. */
  computer: z.string().optional(),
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
  /** What the replies handed over, the newest first. */
  made: ChatFileSchema.array(),
  /** What the person sent, the newest first, but for what the replies handed back. */
  sent: ChatFileSchema.array(),
});

type ChatFile = z.output<typeof ChatFileSchema>;
type Named = Pick<ChatFile, "at" | "messageId" | "path">;

/**
 * The files of a chat's own conversation, each once, by where it is: what
 * its replies handed over and what the person sent, with where each is now.
 */
export async function filesOfChat(
  chatId: ChatId,
): Promise<z.output<typeof ChatFilesSchema>> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return { made: [], sent: [] };
  }
  const read = await ChatReads.transcript({ chatId, live: false, sessionId });
  if (read.isErr()) {
    throw read.error;
  }
  const made: Named[] = [];
  const sent: Named[] = [];
  // The newest message first, and its files in the order it has them.
  for (const message of read.value.toReversed()) {
    const at = message.metadata.createdAt.getTime();
    const named = message.role === "assistant" ? made : sent;
    for (const path of pathsOf(message)) {
      named.push({ at, messageId: message.id, path });
    }
  }
  const versions = newestVersions(read.value);
  const located = await locate(chatId, [...made, ...sent]);
  const seen = new Set<string>();
  // By place, since two replies may name one file by two paths.
  const newestFirst = (named: readonly Named[]) =>
    named.flatMap((file): ChatFile[] => {
      const place = located.get(file.path) ?? { hostPath: null, isHere: false };
      const key = place.hostPath ?? file.path;
      if (seen.has(key)) {
        return [];
      }
      seen.add(key);
      const version = versions.get(file.path);
      return [
        {
          ...file,
          ...place,
          ...(version !== undefined && version > 1 && { version }),
        },
      ];
    });
  return { made: newestFirst(made), sent: newestFirst(sent) };
}

/**
 * Where the files each chat's replies handed over go on this computer, kept
 * until its records move, since finding them reads what the chat was told of
 * the computers it ran on. Whether a file is still there is asked each time.
 */
const handedOverPlaces = cacheByChatGeneration<(AbsolutePath | null)[]>();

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
export async function filesHandedOver(): Promise<
  z.output<typeof HandedOverFileSchema>[]
> {
  const perChat = await parallel(
    { limit: LOOKUP_LIMIT },
    listChatIds(),
    async (chatId) => {
      const sessionId = sessionOfChat(chatId);
      const digest = sessionId && (await chatDigest(chatId, sessionId));
      if (!digest || digest.madeFiles.length === 0) {
        return [];
      }
      const files = digest.madeFiles.filter((path) => !path.endsWith("/"));
      const hostPaths = await handedOverPlaces(chatId, sessionId, async () => [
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

function pathsOf(message: SessionMessage.WithParts): string[] {
  if (message.role === "assistant") {
    return [...pathsNamedInMessage(message)];
  }
  if (message.role !== "user") {
    return [];
  }
  return message.parts.flatMap((part) =>
    part.type === "data-attachments"
      ? part.data.files.map((file) => file.filePath)
      : [],
  );
}

/** The highest version number a reply's record gave each path it named. */
function newestVersions(
  messages: readonly SessionMessage.WithParts[],
): Map<string, number> {
  const versions = new Map<string, number>();
  for (const part of messages.flatMap((message) => message.parts)) {
    if (part.type !== "data-fileVersions" || part.data.kind !== undefined) {
      continue;
    }
    for (const { number, path } of part.data.files) {
      versions.set(path, Math.max(versions.get(path) ?? 0, number ?? 0));
    }
  }
  return versions;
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
  const hostPaths = await resolveWorkspaceFilePaths({ chatId, filePaths });
  const holding = await computersHolding({ chatId, filePaths });
  return new Map(
    await Promise.all(
      [...bare].map(async ([path, asked]) => {
        const hostPath = hostPaths.get(asked) ?? null;
        const computer = holding.get(asked);
        const isHere = hostPath !== null && (await pathExists(hostPath));
        return [
          path,
          { hostPath, isHere, ...(computer !== undefined && { computer }) },
        ] as const;
      }),
    ),
  );
}
