import mime from "mime-types";
import crypto from "node:crypto";
import path from "node:path";

import { AGENT_FILES_LANGUAGE } from "../constants";
import { type ChatId } from "../schemas/chat-id";
import { workDir, writeOwnWorkFile } from "./work-dir";

/** The folder of a chat's work folder that what its model drew is saved in. */
const FOLDER = "pictures";

/**
 * Saves a file the chat's model sent as part of its reply (a picture an image
 * model drew) to the chat's work folder, and answers the words that show it:
 * a files fence, as the agent writes one, which every build draws as a card
 * and every model reads as a path. The name is the bytes' own, so a file sent
 * twice is kept once.
 */
export async function savedReplyFile({
  bytes,
  chatId,
  mediaType,
}: {
  bytes: Uint8Array;
  chatId: ChatId;
  mediaType: string;
}): Promise<string> {
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  const name = `${digest.slice(0, 12)}.${mime.extension(mediaType) || "bin"}`;
  await writeOwnWorkFile(path.join(workDir(chatId), FOLDER, name), bytes);
  return `\`\`\`${AGENT_FILES_LANGUAGE}\n${FOLDER}/${name}\n\`\`\``;
}
