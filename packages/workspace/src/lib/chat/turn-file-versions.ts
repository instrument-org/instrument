import { existsSync } from "node:fs";
import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { keepVersion, trimVersions } from "../file-versions";
import { filesNamedIn } from "../parse-files-block";
import { sessionOfChat } from "../record-folders";
import { resolveWorkspaceFilePaths } from "../resolve-workspace-file-path";
import { workDir, workFoldersRoot } from "../work-dir";
import { sessionToolFs } from "../tool-fs";
import { isTypedByUser } from "../typed-by-user";
import { shellPath } from "../workspace-fs-layout";
import { thisDevice } from "./asks";
import { takeOriginals } from "./turn-originals";
import { keepHeldOfChanged } from "./turn-start-files";
import { keptOf, versionRecords } from "./version-records";
import { VERSIONS_FOLDER, VERSIONS_FOLDERS } from "./versions-folder";

/** The most files one reply's versions are kept for. */
const MOST_FILES = 10;

type Entry = SessionMessageDataPart.FileVersionsDataPart["files"][number];

/**
 * Keeps a version of each file the turn's reply handed over in its files
 * fence, as the turn left it, and records them on the reply
 * (`data-fileVersions`), so its card can still show them once a later turn
 * changes one. Only what the reply listed: a file the turn changed without
 * listing it is not known to be the turn's. A listed file in the work
 * folder is kept like any other, since listing it hands it over; a kept
 * copy itself is not. A file a reply in the same round already handed
 * over stays that version (`roundOf`), so a task's turn and the chat's
 * after it make one. Run as the turn ends, before the next one can start, or
 * as a message joins it after a finished reply, so no later write is taken
 * for this reply's.
 */
export async function keepTurnFileVersions({
  chatId,
  messages,
  sessionId,
}: {
  chatId: ChatId;
  messages: readonly SessionMessage.WithParts[];
  sessionId: StoreId.Session;
}): Promise<void> {
  const start = messages.findLastIndex((message) => message.role === "user");
  const turn = messages.slice(start + 1);
  const reply = turn.findLast((message) => message.role === "assistant");
  await keepHeldOfChanged({ chatId, sessionId });
  const { files: originals, made } = takeOriginals(sessionId);
  if (
    reply === undefined ||
    reply.parts.some(
      (part) =>
        part.type === "data-fileVersions" && part.data.kind === undefined,
    )
  ) {
    return;
  }
  const round = await roundOf(chatId, reply.id);
  const record = (
    files: Entry[],
    kind?: SessionMessageDataPart.FileVersionsDataPart["kind"],
  ) =>
    recordFileVersions({
      chatId,
      files,
      kind,
      made: kind === "original" ? made : [],
      messageId: reply.id,
      round,
      sessionId,
    });
  // What the turn's tools kept before first changing a file goes first, so
  // the reply's own record of the file stays its newest.
  if (originals.length > 0 || made.length > 0) {
    await record(originals, "original");
  }
  const files = await keepNamedFiles({ chatId, messages, round, sessionId });
  if (files.length > 0) {
    await record(files);
  }
  if (originals.length > 0 || files.length > 0) {
    await trimVersions(
      VERSIONS_FOLDERS.map((name) => path.join(workDir(chatId), name)),
      { within: workFoldersRoot() },
    );
  }
}

/**
 * Records on `messageId`, the turn's last assistant message, the originals
 * a turn kept (`takeOriginals`) that no reply recorded, so a stopped,
 * failed or step-limited turn's are among each file's versions too. Every
 * turn end takes them; at one that ended normally `keepTurnFileVersions`
 * took them first, and none are left.
 */
export async function recordTurnOriginals({
  chatId,
  made,
  messageId,
  originals,
  sessionId,
}: {
  chatId: ChatId;
  made: AbsolutePath[];
  messageId: StoreId.Message;
  originals: Entry[];
  sessionId: StoreId.Session;
}): Promise<void> {
  await recordFileVersions({
    chatId,
    files: originals,
    kind: "original",
    made,
    messageId,
    round: await roundOf(chatId),
    sessionId,
  });
  await trimVersions(
    VERSIONS_FOLDERS.map((name) => path.join(workDir(chatId), name)),
    { within: workFoldersRoot() },
  );
}

/**
 * The round of work a turn of the chat's belongs to: the message the person
 * last wrote in the chat's own session, which a task's turn and a wake's
 * answer too, or for `reply`, a message of that session, the last one written
 * before it. Undefined when it has none.
 */
async function roundOf(
  chatId: ChatId,
  reply?: StoreId.Message,
): Promise<StoreId.Message | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    return undefined;
  }
  const read = await ChatReads.transcript({ chatId, sessionId });
  if (read.isErr()) {
    return undefined;
  }
  const at = read.value.findIndex(({ id }) => id === reply);
  return read.value
    .slice(0, at === -1 ? undefined : at)
    .findLast((message) => message.role === "user" && isTypedByUser(message))
    ?.id;
}

async function recordFileVersions({
  chatId,
  files,
  kind,
  made,
  messageId,
  round,
  sessionId,
}: {
  chatId: ChatId;
  files: Entry[];
  kind: SessionMessageDataPart.FileVersionsDataPart["kind"];
  made: AbsolutePath[];
  messageId: StoreId.Message;
  round: StoreId.Message | undefined;
  sessionId: StoreId.Session;
}): Promise<void> {
  const saved = await ChatWrites.savePart(
    {
      data: {
        device: thisDevice(),
        files,
        ...(kind && { kind }),
        ...(made.length > 0 && { made }),
        ...(round && { round }),
      },
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-fileVersions",
    },
    chatId,
  );
  if (saved.isErr()) {
    throw saved.error;
  }
}

/** Keeps a version of each file the turn's reply names in its files fence. */
async function keepNamedFiles({
  chatId,
  messages,
  round,
  sessionId,
}: {
  chatId: ChatId;
  messages: readonly SessionMessage.WithParts[];
  round: StoreId.Message | undefined;
  sessionId: StoreId.Session;
}): Promise<Entry[]> {
  const start = messages.findLastIndex((message) => message.role === "user");
  const turn = messages.slice(start + 1);
  const text = turn
    .flatMap((message) =>
      message.role === "assistant"
        ? message.parts.flatMap((part) =>
            part.type === "text" ? [part.text] : [],
          )
        : [],
    )
    .join("\n\n");
  const named = [...new Set(filesNamedIn(text))]
    .filter((written) => !written.endsWith("/"))
    .slice(0, MOST_FILES);
  if (named.length === 0) {
    return [];
  }
  const resolved = await resolveWorkspaceFilePaths({
    chatId,
    filePaths: named,
  });
  const records = await versionRecords(chatId);
  // Read as the agent reads, so a listed symlink cannot copy out what the
  // rules keep it from.
  const agentFs = await sessionToolFs({ chatId, sessionId, signal: undefined });
  const folder = path.join(workDir(chatId), VERSIONS_FOLDER);
  const versionsFolders = VERSIONS_FOLDERS.map((name) =>
    path.join(workDir(chatId), name),
  );
  const files: Entry[] = [];
  for (const written of named) {
    const hostPath = resolved.get(written);
    if (
      !hostPath ||
      files.some((file) => file.hostPath === hostPath) ||
      versionsFolders.some((versions) => isInside(versions, hostPath))
    ) {
      continue;
    }
    // A file whose version the disk refuses is left out, so the reply's
    // other files still keep theirs.
    const kept = await keepVersion({
      file: hostPath,
      folder,
      ...keptOf(records, hostPath, folder),
      read: () => agentFs.fs.readFileBuffer(shellPath(hostPath)),
      ...(round && { round }),
      within: workFoldersRoot(),
    }).catch(() => undefined);
    if (kept) {
      files.push({
        ...(kept.copy !== undefined && {
          copy: AbsolutePathSchema.parse(kept.copy),
        }),
        hash: kept.hash,
        hostPath,
        number: kept.number,
        path: written,
        size: kept.size,
      });
    }
  }
  return files;
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

/**
 * The messages with every kept copy left out that is not on this computer:
 * one another computer made, since a copy is only on the computer that made
 * it, marked `away`, and one the trim has since removed.
 */
export function withCopiesHere(
  messages: SessionMessage.WithParts[],
): SessionMessage.WithParts[] {
  const here = thisDevice();
  const isHere = (device: string, copy: string | undefined) =>
    copy === undefined || (device === here && existsSync(copy));
  return messages.map((message) =>
    message.parts.some(
      (part) =>
        part.type === "data-fileVersions" &&
        part.data.files.some((file) => !isHere(part.data.device, file.copy)),
    )
      ? {
          ...message,
          parts: message.parts.map((part) =>
            part.type === "data-fileVersions"
              ? {
                  ...part,
                  data: {
                    ...part.data,
                    files: part.data.files.map(({ copy, ...file }) =>
                      copy === undefined
                        ? file
                        : isHere(part.data.device, copy)
                          ? { ...file, copy }
                          : part.data.device === here
                            ? file
                            : { ...file, away: true },
                    ),
                  },
                }
              : part,
          ),
        }
      : message,
  );
}
