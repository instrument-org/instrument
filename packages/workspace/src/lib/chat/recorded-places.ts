import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { chatSessions } from "../chat-info";
import { ChatReads } from "../chat-reads";
import { normalizePath } from "../normalize-path";
import { shellPath } from "../workspace-fs-layout";
import { computerName, computerOf, thisDevice } from "./asks";

/** A file in a chat's work folder: `~/.instrument/work/<workspace>/<chat>/`. */
const IN_WORK_FOLDER = /\/\.instrument\/work\/[^/]+\/[^/]+\/(.+)$/;

/**
 * The other computer each of these paths was on when a reply of the chat's
 * handed it over, by its name, from what the turn recorded as it ended
 * (`data-fileVersions`). A path relative to the work folder says nothing of
 * which computer's it is, and the record does. Given in the shell's spelling,
 * and only for paths with nothing at them here. A path this computer recorded
 * too is left out, since the file was here and is gone.
 */
export async function recordedElsewhere(
  chatId: ChatId,
  paths: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const devices = new Map<string, Set<DeviceId>>();
  for (const { id: sessionId } of await chatSessions(chatId)) {
    const read = await ChatReads.transcript({
      chatId,
      inherited: false,
      sessionId,
    });
    if (read.isErr()) {
      continue;
    }
    for (const message of read.value) {
      for (const part of message.parts) {
        if (part.type !== "data-fileVersions" || part.data.kind !== undefined) {
          continue;
        }
        for (const file of part.data.files) {
          const hostPath = normalizePath(shellPath(file.hostPath));
          const inWork = IN_WORK_FOLDER.exec(hostPath)?.[1];
          for (const named of [hostPath, inWork]) {
            if (named !== undefined && paths.has(named)) {
              // Set again so the newest record's computer comes last.
              const on = devices.get(named) ?? new Set();
              on.delete(part.data.device);
              devices.set(named, on.add(part.data.device));
            }
          }
        }
      }
    }
  }
  const here = thisDevice();
  const found = new Map<string, string>();
  for (const [named, on] of devices) {
    const computers = await Promise.all([...on].map(computerOf));
    const newest = computers.at(-1);
    if (newest !== undefined && !computers.includes(here)) {
      found.set(named, await computerName(newest));
    }
  }
  return found;
}
