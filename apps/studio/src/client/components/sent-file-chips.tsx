import { useChatPicture } from "@/client/hooks/use-chat-picture";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { getComputerFileUrl } from "@/client/lib/computer-file-url";
import {
  type SessionMessageDataPart,
  CHAT_FOLDER_NAMES,
  type ChatId,
} from "@instrument-org/workspace/client";

import { getFileType } from "@/shared/get-file-type";
import { createContext, use, useState } from "react";

import { AttachedFilePreview } from "./attached-file-preview";
import { type SentFiles } from "./task/pending-prompts";
import { useTranscriptHostPaths } from "./transcript/transcript-data";

/** The files of messages on their way to the chat, which it can't be asked for yet. */
export const SendingFilesContext = createContext<SentFiles>(new Map());

// TODO(2026-07-23): legacy attachment-path normalization, added 2026-06-23.
// Pre-`attachments/` tasks stored upload paths as `./user-provided/…` or
// `./agent-retrieved/…` in message file parts. The workspace-layout migration
// moved the files into `attachments/` but left those stored paths stale, so
// their host paths never resolved and nothing was drawn for them. Remap to
// the current location for display.
const LEGACY_ATTACHMENT_DIR_PREFIXES = ["user-provided/", "agent-retrieved/"];

/**
 * The files a sent message carried, as the chips the composer gave them, in
 * the order they were attached: a picture's own thumbnail or the file's type,
 * and its name. A press opens it in the chat's pane, a picture large.
 */
export function SentFileChips({
  chatId,
  files,
}: {
  chatId: ChatId;
  files: SessionMessageDataPart.FileAttachmentDataPart[];
}) {
  const attachments = files.map((file) => ({
    ...file,
    filePath: normalizeAttachmentFilePath(file.filePath),
  }));
  const sending = use(SendingFilesContext);
  const hostPaths = useTranscriptHostPaths(
    attachments.flatMap(({ filePath }) =>
      sending.has(filePath) ? [] : [filePath],
    ),
    chatId,
  );
  return attachments.flatMap((file, index) => {
    const hostPath = hostPaths[file.filePath];
    if (hostPath === null) {
      return [];
    }
    return [
      <SentFileChip
        chatId={chatId}
        file={file}
        // By its place, which its stored copy has too under another path.
        key={index}
        look={
          sending.get(file.filePath) ??
          (hostPath === undefined
            ? undefined
            : {
                hostPath,
                url: getComputerFileUrl({ hostPath, version: file.modifiedAt }),
              })
        }
      />,
    ];
  });
}

function SentFileChip({
  chatId,
  file,
  look,
}: {
  chatId: ChatId;
  file: Pick<
    SessionMessageDataPart.FileAttachmentDataPart,
    "filename" | "mimeType"
  > & { filePath: string };
  /** Where it is and what draws it; none until its place on the computer is known. */
  look: { hostPath?: string; url?: string } | undefined;
}) {
  const showChatFile = useShowChatFile();
  // A file just sent goes on as the box showed it while its message is stored
  // and its place in the chat is looked up.
  const [lastLook, setLastLook] = useState(look);
  if (
    look &&
    !(look.hostPath === lastLook?.hostPath && look.url === lastLook?.url)
  ) {
    setLastLook(look);
  }
  const shown = look ?? lastLook;
  const hostPath = shown?.hostPath;
  const { isShownBeside, ref } = useChatPicture({
    chatId,
    hostPath:
      hostPath !== undefined && getFileType({ filename: hostPath }) === "image"
        ? hostPath
        : undefined,
  });
  return (
    <AttachedFilePreview
      buttonRef={ref}
      filename={file.filename}
      isSelected={isShownBeside}
      mimeType={file.mimeType}
      onClick={() => {
        showChatFile(file.filePath);
      }}
      // With no look yet, the chip is its name and icon, at the size it keeps.
      {...shown}
    />
  );
}

export function normalizeAttachmentFilePath(filePath: string): string {
  const bare = filePath.startsWith("./") ? filePath.slice(2) : filePath;
  const legacyPrefix = LEGACY_ATTACHMENT_DIR_PREFIXES.find((prefix) =>
    bare.startsWith(prefix),
  );
  return legacyPrefix
    ? `${CHAT_FOLDER_NAMES.attachments}/${bare.slice(legacyPrefix.length)}`
    : bare;
}
