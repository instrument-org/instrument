import type { Ref } from "react";

import { type OpenTarget } from "@/shared/open-target";
import { formatByteSize } from "@/client/components/extend/file-system-format";

import { AttachedItemPreview } from "./attached-item-preview";
import { FileTypeIcon } from "./extend/file-system-icons";
import { ImageWithFallback } from "./image-with-fallback";
import { Badge } from "./ui/badge";

/**
 * A file attached to the message, as a chip: a picture's own thumbnail as its
 * mark, or the file's type, and its name. Pressed, a picture opens large.
 */
export function AttachedFilePreview({
  buttonRef,
  filename,
  hostPath,
  isSelected,
  mimeType,
  onClick,
  onRemove,
  size,
  url,
}: {
  /** The chip's own button (`AttachedItemPreview`). */
  buttonRef?: Ref<HTMLButtonElement>;
  filename: string;
  /** Where it is on disk, which dragging it out of the window carries; none for words pasted in. */
  hostPath?: string;
  /** Whether the file is the one shown under the composer or beside it. */
  isSelected?: boolean;
  mimeType?: string;
  onClick?: () => void;
  onRemove?: () => void;
  size?: number;
  url?: string;
}) {
  const isImage = mimeType?.startsWith("image/") === true && Boolean(url);
  return (
    <AttachedItemPreview
      buttonRef={buttonRef}
      extension
      icon={
        isImage && url ? (
          <ImageWithFallback
            alt={filename}
            className="size-4 object-contain"
            fallbackClassName="size-4"
            filename={filename}
            src={url}
          />
        ) : (
          <FileTypeIcon
            className="size-4 shrink-0 text-muted-foreground"
            fileName={filename}
          />
        )
      }
      {...(hostPath
        ? {
            hostPath,
            target: { kind: "path", path: hostPath } satisfies OpenTarget,
          }
        : {})}
      isSelected={isSelected}
      label={filename}
      onClick={onClick}
      onRemove={onRemove}
      tooltip={
        <div className="flex items-center gap-2">
          <p>{filename}</p>
          {size && <Badge variant="secondary">{formatByteSize(size)}</Badge>}
        </div>
      }
    />
  );
}
