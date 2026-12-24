import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { bytesHash, contentsOf, isChangedSince } from "../file-versions";
import { sessionToolFs } from "../tool-fs";
import { shellPath } from "../workspace-fs-layout";
import { thisDevice } from "./asks";
import {
  keepOriginal,
  setStartContents,
  takeStartContents,
} from "./turn-originals";
import { versionRecords } from "./version-records";

/** The most bytes one turn holds of files as they were when it began. */
const MOST_HELD_BYTES = 32 * 1024 * 1024;

/**
 * Holds, as a turn begins, what each file the chat has versions of contains
 * if it was changed since the newest one. An edit tool or a shell command
 * keeps a file before it writes it (`keepOriginal`), but a program the turn
 * runs, a Python script say, writes unseen, and Undo then has only the last
 * version recorded to go back to, which is older than what the person saved
 * since. A file still as its newest version has it needs nothing held.
 */
export async function holdFilesChangedBeforeTurn({
  chatId,
  sessionId,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}): Promise<void> {
  const here = thisDevice();
  const newest = new Map(
    (await versionRecords(chatId))
      .filter((record) => record.device === here)
      .map((record) => [record.file, record]),
  );
  const changed = (
    await Promise.all(
      [...newest].map(async ([file, record]) =>
        (await isChangedSince(file, record)) ? [file] : [],
      ),
    )
  ).flat();
  if (changed.length === 0) {
    return;
  }
  // Read as the agent reads, so nothing the rules keep it from is held.
  const agentFs = await sessionToolFs({ chatId, sessionId, signal: undefined });
  const held = new Map<string, Uint8Array>();
  let total = 0;
  for (const file of changed) {
    const bytes = await agentFs.fs
      .readFileBuffer(shellPath(file))
      .catch(() => undefined);
    if (bytes !== undefined && total + bytes.length <= MOST_HELD_BYTES) {
      held.set(file, bytes);
      total += bytes.length;
    }
  }
  setStartContents(sessionId, held);
}

/**
 * As the turn ends, keeps as the turn's originals what it held of files it
 * changed and no tool kept, and lets go of the rest. Called before the
 * turn's originals are taken (`takeOriginals`).
 */
export async function keepHeldOfChanged({
  chatId,
  sessionId,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}): Promise<void> {
  for (const [file, bytes] of takeStartContents(sessionId)) {
    const now = await contentsOf(file);
    if (now !== undefined && now.hash !== bytesHash(bytes)) {
      await keepOriginal({
        bytes,
        chatId,
        hostPath: file,
        isNew: false,
        sessionId,
      });
    }
  }
}
