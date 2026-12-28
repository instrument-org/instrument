import { useChatPicture } from "@/client/hooks/use-chat-picture";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { getComputerFileUrl } from "@/client/lib/computer-file-url";
import {
  type SessionMessageDataPart,
  CHAT_FOLDER_NAMES,
  type ChatId,
} from "@instrument-org/workspace/client";

import { getFileType } from "@/shared/get-file-type";

import { AttachedFilePreview } from "./attached-file-preview";
import { useTranscriptHostPaths } from "./transcript/transcript-data";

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
  const hostPaths = useTranscriptHostPaths(
    attachments.map((file) => file.filePath),
    chatId,
  );
  return attachments.flatMap((file) => {
    const hostPath = hostPaths[file.filePath];
    if (hostPath === null) {
      return [];
    }
    return [
      <SentFileChip
        chatId={chatId}
        file={file}
        hostPath={hostPath}
        key={file.filePath}
      />,
    ];
  });
}

function SentFileChip({
  chatId,
  file,
  hostPath,
}: {
  chatId: ChatId;
  file: Pick<
    SessionMessageDataPart.FileAttachmentDataPart,
    "filename" | "mimeType" | "modifiedAt"
  > & { filePath: string };
  hostPath: string | undefined;
}) {
  const showChatFile = useShowChatFile();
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
      // Until its place on the computer is known, the chip is its name and
      // icon, at the size it keeps.
      {...(hostPath !== undefined && {
        hostPath,
        url: getComputerFileUrl({ hostPath, version: file.modifiedAt }),
      })}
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
