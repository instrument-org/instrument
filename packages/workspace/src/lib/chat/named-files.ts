import path from "node:path";
import { group } from "radashi";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { pathsNamedInMessage } from "../paths-named-in-message";
import { resolveWorkspaceFilePaths } from "../resolve-workspace-file-path";

/** A file or folder a chat's messages show, at the newest message that does. */
export interface NamedFile {
  /** When that message was written, in ms. */
  at: number;
  messageId: StoreId.Message;
  /** The path as the message has it, a folder's ending in a slash. */
  path: string;
  /** Which version of it the chat is on, once there is more than one. */
  version?: number;
}

/** The files of a chat, each once and the newest first. */
export interface NamedFiles {
  /** What its replies handed over. */
  made: NamedFile[];
  /** What the person sent, but for what a reply handed back. */
  sent: NamedFile[];
}

/**
 * The files a chat's own conversation shows, read off its messages: the one
 * list its row, its files button and the search over every chat's files are
 * made from, so they agree. A file merely open as a message was sent is not
 * among them, since the message shows no sign of it.
 *
 * Two messages may name one file by two paths (a computer's own spelling, a
 * path relative to the work folder), so paths that end in the same name are
 * compared by where they are on this computer.
 */
export async function namedFiles(
  chatId: ChatId,
  messages: readonly SessionMessage.WithParts[],
): Promise<NamedFiles> {
  const versions = newestVersions(messages);
  const made: NamedFile[] = [];
  const sent: NamedFile[] = [];
  for (const message of messages.toReversed()) {
    const at = message.metadata.createdAt.getTime();
    const named = message.role === "assistant" ? made : sent;
    for (const each of pathsShownIn(message)) {
      const version = versions.get(each);
      named.push({
        at,
        messageId: message.id,
        path: each,
        ...(version !== undefined && version > 1 && { version }),
      });
    }
  }
  const places = await placesOfLikeNames(
    chatId,
    [...made, ...sent].map((file) => file.path),
  );
  const seen = new Set<string>();
  const once = (files: NamedFile[]) =>
    files.filter((file) => {
      const place = places.get(file.path) ?? file.path;
      return !seen.has(place) && seen.add(place);
    });
  return { made: once(made), sent: once(sent) };
}

/** Every path the message shows as a file or folder: handed over in a reply, or sent with a message. */
function pathsShownIn(message: SessionMessage.WithParts): Iterable<string> {
  if (message.role === "assistant") {
    return pathsNamedInMessage(message);
  }
  if (message.role !== "user") {
    return [];
  }
  return message.parts.flatMap((part) => {
    if (part.type === "data-attachments") {
      return part.data.files.map((file) => file.filePath);
    }
    if (part.type !== "data-viewContext") {
      return [];
    }
    const chips = (part.data.attached ?? []).flatMap((chip) =>
      chip.kind === "paths" ? chip.items : [],
    );
    const chosen = (part.data.chosen ?? []).flatMap(({ kind, mount }) =>
      mount === undefined ? [] : [{ kind, path: mount }],
    );
    return [...chips, ...chosen].map((item) =>
      item.kind === "folder" ? asFolder(item.path) : item.path,
    );
  });
}

/** A folder's path the way a hold names one, with a trailing slash. */
function asFolder(folder: string): string {
  return folder.endsWith("/") ? folder : `${folder}/`;
}

/**
 * Where each path that shares its last name with another one is on this
 * computer. The rest name no file twice, and finding a place costs a read of
 * the chat's folders and rules, so they are left out.
 */
async function placesOfLikeNames(
  chatId: ChatId,
  paths: readonly string[],
): Promise<Map<string, string | null>> {
  const byName = group([...new Set(paths)], (each) =>
    path.posix
      .basename(each.replaceAll("\\", "/"))
      .normalize("NFC")
      .toLowerCase(),
  );
  const alike = Object.values(byName).flatMap((same) =>
    same && same.length > 1 ? same : [],
  );
  if (alike.length === 0) {
    return new Map();
  }
  // A folder's place is asked for without the slash that marks it.
  const bare = (each: string) => each.replace(/\/$/, "");
  const places = await resolveWorkspaceFilePaths({
    chatId,
    filePaths: alike.map(bare),
  });
  return new Map(alike.map((each) => [each, places.get(bare(each)) ?? null]));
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
    for (const { number, path: named } of part.data.files) {
      versions.set(named, Math.max(versions.get(named) ?? 0, number ?? 0));
    }
  }
  return versions;
}
