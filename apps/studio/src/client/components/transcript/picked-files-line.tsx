import { useChatPicture } from "@/client/hooks/use-chat-picture";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { getComputerFileUrl } from "@/client/lib/computer-file-url";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { PaperclipIcon } from "@phosphor-icons/react/Paperclip";

import { FileTypeIcon } from "../extend/file-system-icons";
import { ChatLine } from "../chat-line";
import { ImageWithFallback } from "../image-with-fallback";
import { useTranscriptHostPaths } from "./transcript-data";

/**
 * A message the person sent by choosing files on a card, drawn where the card
 * was answered as one muted line in the agent's column, the way an answered
 * permission card leaves one: what was added, then each file as a small tag,
 * or each photo as a thumbnail. A press opens it in the chat's pane.
 */
export function PickedFilesLine({
  chatId,
  files,
  picked,
}: {
  chatId: ChatId;
  files: SessionMessageDataPart.FileAttachmentDataPart[];
  picked: SessionMessageDataPart.PickedFiles;
}) {
  const showChatFile = useShowChatFile();
  const hostPaths = useTranscriptHostPaths(
    files.map((file) => file.filePath),
    chatId,
  );
  const noun = picked.of === "photos" ? "photo" : "file";
  return (
    <ChatLine data-picked-files={picked.ask} icon={<PaperclipIcon />}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{`You added ${files.length} ${noun}${files.length === 1 ? "" : "s"}`}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          {files.map((file) => {
            const hostPath = hostPaths[file.filePath];
            const url = hostPath
              ? getComputerFileUrl({ hostPath, version: file.modifiedAt })
              : undefined;
            const open = () => {
              showChatFile(file.filePath);
            };
            return picked.of === "photos" &&
              file.mimeType.startsWith("image/") &&
              hostPath &&
              url ? (
              <PickedPhoto
                chatId={chatId}
                filename={file.filename}
                hostPath={hostPath}
                key={file.filePath}
                onOpen={open}
                url={url}
              />
            ) : (
              <button
                className="inline-flex h-6 max-w-48 min-w-0 items-center gap-1.5 rounded-md border border-border bg-card px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                key={file.filePath}
                onClick={open}
                type="button"
              >
                <FileTypeIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  fileName={file.filename}
                />
                <span className="truncate">{file.filename}</span>
              </button>
            );
          })}
        </span>
      </div>
    </ChatLine>
  );
}

function PickedPhoto({
  chatId,
  filename,
  hostPath,
  onOpen,
  url,
}: {
  chatId: ChatId;
  filename: string;
  hostPath: string;
  onOpen: () => void;
  url: string;
}) {
  const { isShownBeside, ref } = useChatPicture({ chatId, hostPath });
  return (
    <button
      aria-label={filename}
      className={cn(
        "size-7 shrink-0 overflow-hidden rounded-md ring-1 ring-foreground/8 outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isShownBeside && "ring-2 ring-ring",
      )}
      onClick={onOpen}
      ref={ref}
      title={filename}
      type="button"
    >
      <ImageWithFallback
        alt=""
        className="size-full object-cover"
        fallbackClassName="size-4"
        filename={filename}
        src={url}
      />
    </button>
  );
}
