import mime from "mime-types";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import path from "node:path";

import { CHAT_FOLDER_NAMES } from "../../constants";
import { type ChatId } from "../../schemas/chat-id";
import { formatBytes } from "../format-bytes";
import { shellPath } from "../shell-path";
import { workDir, writeOwnWorkFile } from "../work-dir";
import { noteUnreadPages } from "./unread-pages";

/**
 * What an app's answer has besides its data, for the bash call that asked:
 * a picture or file saved to the chat's work folder, words sent beside a
 * structured result, or the app's guide where the model had not read it. A
 * command prints the data alone, so that it goes through a pipe, into a file
 * or to a script as the service sent it, and the call's own result says these.
 */
const besides = new AsyncLocalStorage<string[]>();

/** Runs a bash call with `lines` collecting what its apps sent besides their data. */
export function withAppBesides<T>(lines: string[], run: () => T): T {
  return besides.run(lines, run);
}

export function recordAppBeside(line: string): void {
  besides.getStore()?.push(line);
}

/** An app's guide beside an answer, ahead of the rest, since a long list is cut at its end. */
export function recordAppGuideBeside(line: string): void {
  besides.getStore()?.unshift(line);
}

/** Says beside the data that an answer is one page of several, until the call reads the rest. */
export function recordAppPage(page: Parameters<typeof noteUnreadPages>[1]) {
  const lines = besides.getStore();
  if (lines) {
    noteUnreadPages(lines, page);
  }
}

/** An app's answer that is one file and nothing else. */
export interface FileAnswer {
  bytes: Uint8Array;
  mimeType?: string;
}

const answers = new AsyncLocalStorage<{ file?: FileAnswer }>();

/**
 * Runs a command with `answer` taking the file its result is, where it is
 * one, so `--out` writes the file itself rather than the words about it.
 */
export function withFileAnswer<T>(
  answer: { file?: FileAnswer },
  run: () => T,
): T {
  return answers.run(answer, run);
}

export function recordFileAnswer(file: FileAnswer): void {
  const answer = answers.getStore();
  if (answer) {
    answer.file = file;
  }
}

/**
 * Saves a file an app sent to the chat's work folder and says where, in the
 * words the agent reads in its place. The name is the bytes' own, so the same
 * file sent twice is kept once.
 */
export async function keepAppFile(
  file: Parameters<typeof saveAppFile>[0],
): Promise<string> {
  return (await saveAppFile(file)).line;
}

/** `keepAppFile`, with where the file is: no `path` where it could not be saved. */
export async function saveAppFile({
  bytes,
  chatId,
  mimeType,
  slug,
  uri,
}: {
  bytes: Uint8Array;
  chatId: ChatId;
  mimeType?: string;
  slug: string;
  /** The app's own address for it. */
  uri?: string;
}): Promise<{ line: string; path?: string }> {
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  const file = path.join(
    workDir(chatId),
    CHAT_FOLDER_NAMES.toolOutput,
    `${slug}-${digest.slice(0, 12)}.${extensionOf({ mimeType, uri })}`,
  );
  const about = [
    ...(uri === undefined ? [] : [uri]),
    ...(mimeType === undefined ? [] : [mimeType]),
    formatBytes(bytes.byteLength),
  ].join(", ");
  try {
    await writeOwnWorkFile(file, bytes);
  } catch (error) {
    // The call has gone through by now, so it is not failed over this.
    return {
      line: `[${slug} sent a file that could not be saved here (${error instanceof Error ? error.message : String(error)}): ${about}]`,
    };
  }
  const saved = shellPath(file);
  return {
    line: `[${slug} sent a file, saved to ${saved}: ${about}]`,
    path: saved,
  };
}

/** The address's own extension where it is a known one, else the type's. */
function extensionOf({
  mimeType,
  uri,
}: {
  mimeType: string | undefined;
  uri: string | undefined;
}) {
  const named = /\.([a-z0-9]{1,8})(?:[?#].*)?$/i.exec(uri ?? "")?.[1];
  if (named !== undefined && mime.lookup(named)) {
    return named.toLowerCase();
  }
  return (mimeType !== undefined && mime.extension(mimeType)) || "bin";
}
