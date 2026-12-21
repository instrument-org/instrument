import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileActionVisibility } from "@/client/hooks/use-file-action-visibility";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import {
  fileAbsenceLabel,
  useFilePresence,
} from "@/client/hooks/use-file-presence";
import { getFileType } from "@/shared/get-file-type";
import { cn } from "@/client/lib/utils";
import { useState } from "react";

import { FileTypeIcon } from "./extend/file-system-icons";
import { FileActionsMenuItems } from "./file-actions-menu";
import { ImageWithFallback } from "./image-with-fallback";
import { PreviewListItem } from "./preview-list-item";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { contextMenuComponents } from "./ui/menu-components";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function FilePreviewListItem({
  file,
  isSelected = false,
  onClick,
}: {
  file: ViewerFile;
  isSelected?: boolean;
  onClick: () => void;
}) {
  const { filename, hostPath } = file;
  const fileType = getFileType(file);
  const { url } = file;
  const [imageLoadError, setImageLoadError] = useState(false);
  const dragProps = useFileDrag(file);
  const fileActions = useFileActionVisibility(file);
  const hasFileActions =
    fileActions.showCopy || fileActions.showDownload || fileActions.showReveal;
  const { absence, isMissing, percent, ref, service } =
    useFilePresence<HTMLButtonElement>(url);

  const content =
    url && fileType === "image" ? (
      <Tooltip>
        <TooltipTrigger asChild>
          {/* The surface its sibling row takes, squared off, so the two kinds of
              chip in one row sit on the same thing. Styled here rather than
              borrowed from a button variant for the same reason the row is. The
              selected mark goes outside because the image covers the surface a
              tint would land on. */}
          <button
            className={cn(
              "relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-background shadow-xs",
              // No `outline-none`: nothing here draws an outline until the tile
              // is selected or focused, and suppressing the style up front only
              // means every outline below has to turn it back on.
              "transition-[outline] focus-visible:outline-[3px] focus-visible:outline-offset-0 focus-visible:outline-ring/50",
              isSelected &&
                "outline-2 outline-offset-2 outline-brand-100 dark:outline-brand-700",
              absence !== undefined && "opacity-60",
            )}
            disabled={isMissing}
            onClick={onClick}
            ref={ref}
            type="button"
            {...(isMissing ? {} : dragProps)}
          >
            <ImageWithFallback
              alt={filename}
              className="max-h-full max-w-full"
              fallbackClassName="size-12 rounded-lg"
              filename={filename}
              onError={() => {
                setImageLoadError(true);
              }}
              showCheckerboard
              src={url}
            />
          </button>
        </TooltipTrigger>
        <TooltipContent
          className="wrap-break-word"
          collisionPadding={10}
          maxWidth="500px"
        >
          {absence === undefined
            ? hostPath
            : `${fileAbsenceLabel(absence, service, percent)}: ${hostPath}`}
        </TooltipContent>
      </Tooltip>
    ) : (
      <PreviewListItem
        className={cn(absence !== undefined && "opacity-60")}
        disabled={isMissing}
        dragProps={dragProps}
        icon={<FileTypeIcon className="size-5" fileName={filename} />}
        isSelected={isSelected}
        label={filename}
        onClick={onClick}
        ref={ref}
        rightElement={
          absence === undefined ? undefined : (
            <span className="text-[10px] text-muted-foreground">
              {fileAbsenceLabel(absence, service, percent)}
            </span>
          )
        }
        tooltipContent={hostPath}
      />
    );

  // Nothing to copy, save, or reveal once the file is gone.
  if (!hasFileActions || isMissing) {
    return content;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger className="contents">{content}</ContextMenuTrigger>
      <ContextMenuContent>
        <FileActionsMenuItems
          canCopy={!imageLoadError}
          file={file}
          menuComponents={contextMenuComponents}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
