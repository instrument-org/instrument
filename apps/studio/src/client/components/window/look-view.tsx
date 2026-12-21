import { displayLocale } from "@/client/lib/display-locale";
import { computerHiddenFilesAtom, type FileTab } from "@/client/atoms/window";
import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { formatTimestamp } from "@/client/components/extend/file-system-format";
import { FileViewer } from "@/client/components/file-viewer";
import { Button } from "@/client/components/ui/button";
import {
  useWatchedFileGone,
  useWatchedFileUrl,
} from "@/client/hooks/use-watched-file-url";
import { getFileType } from "@/shared/get-file-type";
import { type DrawnIn } from "@/shared/kept-state";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { cn } from "@/client/lib/utils";
import {
  type BrowserTargetId,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type ReactNode } from "react";

import { type LookFolder } from "./look-at";
import { useHostedPage } from "./hosted-page";
import { useCloudDownload } from "@/client/hooks/use-cloud-downloads";
import { ICloudFileWait } from "./not-found";
import { useICloudFileWait } from "./use-icloud-file-wait";
import { type PageHost } from "./page-hosts";

/**
 * What Quick Look and the List's preview beside the rows both show of a file
 * or a folder: the file in its viewer with its static views (a glance, not
 * the file's own place), a page's file drawn live as the page, and a folder
 * as the Finder's Quick Look shows one.
 */

/**
 * A page's file looked at, drawn live: a page drawn in the surface
 * (`drawnIn`), the one page it keeps, drawn into the slot the viewer gives it, and closed as
 * the surface moves off it or goes.
 */
export function useLookedAtPage(
  url: string | undefined,
  { drawnIn, host }: { drawnIn: DrawnIn; host: Omit<PageHost, "into"> },
): {
  page: ReactNode;
  pageTarget: BrowserTargetId | undefined;
} {
  const { setSlot, targetId } = useHostedPage({ drawnIn, host, url });
  return {
    page:
      url === undefined ? undefined : (
        <div className="relative h-full" ref={setSlot} />
      ),
    pageTarget: targetId,
  };
}

export function isPageFile(name: string) {
  return getFileType({ filename: name }) === "html";
}

/**
 * A file in its viewer, watched so a write shows in it, with a page's file
 * shown as `page` when the surface draws one.
 */
export function LookedAtFile({
  className,
  file,
  nameInRow = false,
  onClose,
  onOpen,
  page,
  playerTakesKeyboard = true,
}: {
  /** Added to the viewer's card, for a surface that draws it differently. */
  className?: string;
  file: FileTab;
  /** The name and Open in the viewer's row rather than a head of their own (`FileViewer`'s). */
  nameInRow?: boolean;
  onClose?: () => void;
  /** Opens the file where its folder opens files. */
  onOpen?: (tab: FileTab) => void;
  page?: ReactNode;
  /** Whether a video or a sound's player takes the keyboard (`FileViewer`'s). */
  playerTakesKeyboard?: boolean;
}) {
  const fileUrl = useWatchedFileUrl(file.hostPath);
  // A file in iCloud Drive that isn't here yet says so in place of the
  // viewer, and shows once it lands, as its tab does.
  const iCloudWait = useICloudFileWait({
    hostPath: file.hostPath,
    isMissing: useWatchedFileGone(file.hostPath),
  });
  const download = useCloudDownload(file.hostPath);
  if (fileUrl === undefined) {
    return null;
  }
  if (iCloudWait.stage) {
    return (
      <ICloudFileWait
        hostPath={file.hostPath}
        key={file.hostPath}
        onTryAgain={iCloudWait.tryAgain}
        percent={download?.percent}
        service={iCloudWait.service}
        size={download?.size}
        stage={iCloudWait.stage}
      />
    );
  }
  return (
    <FileViewer
      autoPlay
      className={cn("h-full", className)}
      file={{
        filename: file.name,
        hostPath: file.hostPath,
        url: fileUrl,
      }}
      key={file.hostPath}
      nameInRow={nameInRow}
      {...(onClose ? { onClose } : {})}
      {...(onOpen
        ? {
            onOpen: () => {
              onOpen(file);
            },
          }
        : {})}
      // A page's file is looked at as the page itself, live, the way the tab
      // opening it shows it.
      {...(page ? { page } : {})}
      playerTakesKeyboard={playerTakesKeyboard}
    />
  );
}

/**
 * A folder, the way the Finder's Quick Look shows one: its icon beside its
 * name, how many items it has and when it was last changed. Its size is
 * left out, since knowing it means walking everything inside.
 */
export function FolderCard({
  folder,
  layout = "row",
  onClose,
}: {
  folder: LookFolder;
  /** Beside its name, in a card of its own; or over its name, filling a pane. */
  layout?: "row" | "stack";
  onClose?: () => void;
}) {
  const showHidden = useAtomValue(computerHiddenFilesAtom);
  // The listing the folder opens with, so looking first makes opening it quicker.
  const listing = useQuery(
    computerFolderOptions({ id: WINDOW_ID, path: folder.hostPath }),
  );
  const data = listing.data;
  const count =
    data?.kind === "listing"
      ? data.entries.filter((entry) => showHidden || !entry.hidden).length
      : undefined;
  const modified = formatTimestamp(folder.modifiedAt);
  const isStack = layout === "stack";
  return (
    <div
      className={cn(
        "relative flex items-center",
        isStack
          ? "h-full flex-col justify-center gap-3 px-6 text-center"
          : "gap-5 p-6 pr-12",
      )}
    >
      <FileSystemFolderGlyph
        className="size-24 shrink-0"
        {...(folder.glyphSrc ? { src: folder.glyphSrc } : {})}
      />
      <div className="min-w-0 space-y-1">
        <div className="truncate text-base font-semibold">{folder.name}</div>
        {/* Unseen until the listing is in, so the count appears once
            rather than after a moment of the word "Folder". */}
        <div
          className={cn(
            "text-sm text-muted-foreground",
            listing.isPending && "invisible",
          )}
        >
          {count === undefined
            ? data?.kind === "refused"
              ? "Can’t be read"
              : "Folder"
            : `${count.toLocaleString(displayLocale)}${data?.kind === "listing" && data.truncated ? "+" : ""} ${count === 1 ? "item" : "items"}`}
        </div>
        {modified ? (
          <div className="text-sm text-muted-foreground">
            Modified {modified}
          </div>
        ) : null}
      </div>
      {onClose ? (
        <Button
          aria-label="Close"
          className="absolute top-3 right-3"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}
