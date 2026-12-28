import { shownName } from "@instrument-org/shared";
import { displayLocale } from "@/client/lib/display-locale";

import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileActionVisibility } from "@/client/hooks/use-file-action-visibility";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import {
  type FileAbsence,
  fileAbsenceLabel,
  useFilePresence,
} from "@/client/hooks/use-file-presence";
import { type NamedCloudService } from "@/shared/icloud-file";
import { getFileKindLabel, getFileType } from "@/shared/get-file-type";
import { displayPath } from "@/client/lib/path-utils";
import { cn } from "@/client/lib/utils";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { rpcClient } from "@/client/rpc/client";
import { skipToken, useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";

import { usePrefetchFileOpenTarget } from "../hooks/use-file-open-target";
import { useNearViewport } from "../hooks/use-near-viewport";
import { CardVersionContext } from "./card-version";
import { DrawingPicture } from "./excalidraw-editor/drawing-picture";
import { FileTypeIcon } from "./extend/file-system-icons";
import { formatByteSize } from "./extend/file-system-format";
import { ChatFileMenu, ChatFileMenuItems } from "./chat-file-menu";
import { type FileMenuExtras } from "./file-actions-menu";
import { WindowContext } from "./window/context";
import { PlaceMenu, usePlaceMenuProps } from "./window/place-menu";
import { FileThumbnail } from "./file-thumbnail";
import { SystemFolderIcon } from "./icons/folder-glyph";
import { type MediaCardShape } from "./media-card-shape";
import { MediaCardShell } from "./media-card-shell";
import { PictureCard, PictureLine } from "./picture-card";
import { VideoCard } from "./video-card";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { contextMenuComponents } from "./ui/menu-components";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { VersionTag } from "./version-tag";

/**
 * The box of a row card, for a file or a folder: a thumbnail, its name over
 * what it is, and the arrow of one that opens.
 */
const ROW_CARD =
  "group relative flex items-center gap-3 chat-box py-2.5 pr-3.5 pl-2.5 select-none";

/** The row card where it is one of a list's rows (`IsListRowContext`): the same card with no box of its own. */
const LIST_ROW_CARD =
  "group relative flex items-center gap-3 rounded-[11px] py-1.5 pr-3 pl-1.5 select-none";

/** Whether the row cards here are rows of a list that has its own box, such as a popover's. */
export const IsListRowContext = createContext(false);

/** The control over a whole row card, which shows the card's hover and focus. */
const ROW_CARD_CONTROL =
  "absolute inset-0 z-0 size-full rounded-[11px] group-hover:not-disabled:bg-foreground/4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden";

/** The line under a row card's name, in one line of 16px. */
const ROW_CARD_DETAIL = "mt-px text-xs text-faint-foreground";

export function FilePreviewCard({
  file,
  onClick,
  shape,
}: {
  file: ViewerFile;
  onClick: () => void;
  /** The box a media card takes; ignored by the types drawn as a row. */
  shape?: MediaCardShape;
}) {
  const { filename, mimeType } = file;
  const fileType = getFileType({ filename, mimeType });

  // A picture or a video card asks after its own file; a row or a drawing is
  // asked after here.
  if (fileType === "image") {
    return (
      <div>
        <PictureCard file={file} onOpen={onClick} />
      </div>
    );
  }
  if (fileType === "video") {
    return (
      <div>
        <VideoCard file={file} onOpen={onClick} />
      </div>
    );
  }
  return (
    <PresentFileCard
      file={file}
      isDrawing={fileType === "excalidraw"}
      onClick={onClick}
      shape={shape}
    />
  );
}

/**
 * A row or drawing card with where its file stands: the card stays whatever
 * became of the file, drawn as gone or on its way once the origin says so,
 * which is asked only once the card is near the viewport.
 */
export function PresentFileCard({
  detail,
  file,
  isDrawing = false,
  menuExtras,
  onClick,
  shape,
}: {
  /** Said before the file's kind, under its name. */
  detail?: string | undefined;
  file: ViewerFile;
  isDrawing?: boolean;
  menuExtras?: FileMenuExtras | undefined;
  onClick: () => void;
  shape?: MediaCardShape;
}) {
  const { absence, percent, ref, service, size } =
    useFilePresence<HTMLDivElement>(file.url);
  return (
    <div ref={ref}>
      {isDrawing ? (
        <DrawingPreviewCard
          absence={absence}
          file={file}
          onClick={onClick}
          percent={percent}
          service={service}
          shape={shape}
          size={size}
        />
      ) : (
        <FileRowCard
          absence={absence}
          detail={detail}
          file={file}
          menuExtras={menuExtras}
          onClick={onClick}
          percent={percent}
          service={service}
          size={size}
        />
      )}
    </div>
  );
}

/**
 * A folder a reply names, as a row card: the file cards' surface, the folder's
 * mark where a file's picture stands, and what it is under its name, so a
 * folder and a file side by side read as the same kind of thing.
 */
export function FolderRowCard({
  hostPath,
  onClick,
  onLeave,
  path,
}: {
  /** Where the folder is on this computer, once known: what its count and size are read from. */
  hostPath?: string;
  onClick: () => void;
  /** Closes the list the card is in, as its menu goes somewhere. */
  onLeave?: (() => void) | undefined;
  path: string;
}) {
  const name = shownName(path);
  const isListRow = useContext(IsListRowContext);
  const { count, ref, size } = useFolderSummary(hostPath);
  const isInWindow = useContext(WindowContext) !== null;
  const card = (
    <div className={isListRow ? LIST_ROW_CARD : ROW_CARD} ref={ref}>
      <button
        aria-label={`Open ${name}`}
        className={ROW_CARD_CONTROL}
        onClick={onClick}
        type="button"
      />
      <span className="pointer-events-none relative z-10 grid h-11.5 w-9 shrink-0 place-items-center">
        <SystemFolderIcon className="size-9" />
      </span>
      <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-col justify-center text-left">
        <span
          className="truncate text-sm leading-5 text-foreground"
          title={displayPath(path)}
        >
          {name}
        </span>
        {/* Wraps the size away when it has no room, as a file card does. */}
        <span
          className={cn(
            ROW_CARD_DETAIL,
            "flex h-4 min-w-0 flex-wrap overflow-hidden",
          )}
        >
          <span className="truncate">
            {count === undefined
              ? "Folder"
              : count === 0
                ? "Empty folder"
                : `${count.toLocaleString(displayLocale)} ${count === 1 ? "item" : "items"}`}
          </span>
          {size !== undefined && count !== undefined && count > 0 && (
            <span className="whitespace-pre" data-slot="file-size">
              {" · "}
              {formatByteSize(size)}
            </span>
          )}
        </span>
      </div>
      <OpensArrow />
    </div>
  );
  if (hostPath === undefined || !isInWindow) {
    return card;
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
      <FolderCardMenu hostPath={hostPath} onLeave={onLeave} />
    </ContextMenu>
  );
}

/** The menu every folder outside Files' own listing has (`PlaceMenu`). */
function FolderCardMenu({
  hostPath,
  onLeave,
}: {
  hostPath: string;
  onLeave: (() => void) | undefined;
}) {
  return (
    <PlaceMenu {...usePlaceMenuProps()(hostPath, "folder")} onLeave={onLeave} />
  );
}

/** The arrow at the end of a row card that opens something. */
function OpensArrow() {
  return (
    <ArrowUpRightIcon
      aria-hidden
      className="pointer-events-none relative z-10 size-3.5 shrink-0 text-faint-foreground"
    />
  );
}

/** Folder walks a reply's cards run at once; the rest wait their turn. */
const FOLDER_WALKS_AT_ONCE = 2;
let folderWalksRunning = 0;
const folderWalksWaiting: (() => void)[] = [];

/**
 * Runs `walk` once fewer than `FOLDER_WALKS_AT_ONCE` are running, so a reply
 * naming many folders walks a couple at a time. A walk given up on while it
 * waits never starts.
 */
async function inFolderWalkQueue<T>(
  signal: AbortSignal,
  walk: () => Promise<T>,
): Promise<T> {
  if (folderWalksRunning >= FOLDER_WALKS_AT_ONCE) {
    await new Promise<void>((resolve) => {
      folderWalksWaiting.push(resolve);
    });
  }
  folderWalksRunning += 1;
  try {
    signal.throwIfAborted();
    return await walk();
  } finally {
    folderWalksRunning -= 1;
    folderWalksWaiting.shift()?.();
  }
}

/**
 * What a folder card says of what is in it, read once the card comes near
 * the viewport: how many items it has directly in it (one read of the folder),
 * and how many bytes they come to, from a walk queued behind the other
 * cards'. A size the walk could only floor is left unsaid.
 */
function useFolderSummary(hostPath: string | undefined) {
  const { isNear, ref } = useNearViewport<HTMLDivElement>();
  // Nothing is asked of main until the card is near: a card drawn and
  // never reached costs no request.
  const input = isNear && hostPath ? { path: hostPath } : undefined;
  const count = useQuery({
    queryFn: input
      ? () => rpcClient.files.folderItemCount.call(input)
      : skipToken,
    queryKey: ["folderItemCount", input?.path],
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: FOLDER_SUMMARY_STALE_MS,
  });
  const size = useQuery({
    queryFn: input
      ? ({ signal }) =>
          inFolderWalkQueue(signal, () =>
            rpcClient.files.folderSize.call(input, { signal }),
          )
      : skipToken,
    queryKey: ["folderSize", input?.path],
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: FOLDER_SUMMARY_STALE_MS,
  });
  return {
    count: count.data ?? undefined,
    ref,
    size: size.data?.complete ? size.data.bytes : undefined,
  };
}

/** How long a card's count and size stand before a card drawn again reads them afresh. */
const FOLDER_SUMMARY_STALE_MS = 60_000;

/**
 * A file a reply names that this computer has no place for: written on
 * another computer, or somewhere the chat cannot reach. Drawn where a row card
 * would be, saying it is missing or which computer has it, so the reply
 * still shows what it handed over; there is nothing to open, so it is not a
 * control.
 */
export function UnreachableFileRowCard({
  label,
  number,
  path,
}: {
  /** Said in place of the file's kind: missing, or the computer that has it. */
  label: string;
  /** The version the card stands for, once its chat numbers the file's. */
  number?: number | undefined;
  path: string;
}) {
  const isListRow = useContext(IsListRowContext);
  const name = shownName(path);
  return (
    <div
      className={isListRow ? LIST_ROW_CARD : ROW_CARD}
      data-slot="unreachable-file"
    >
      <span className="grid h-11.5 w-9 shrink-0 place-items-center">
        <FileTypeIcon className="size-7 opacity-50" fileName={name} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col justify-center text-left">
        <span
          className="truncate text-sm leading-5 text-muted-foreground"
          title={displayPath(path)}
        >
          {name}
        </span>
        <span className={cn(ROW_CARD_DETAIL, "truncate")}>{label}</span>
      </div>
      {number !== undefined && <VersionTag number={number} />}
    </div>
  );
}

function FileRowCard({
  absence,
  detail,
  file,
  menuExtras,
  onClick,
  percent,
  service,
  size,
}: {
  /** Why the file isn't here, said in place of its kind; a file on its way still opens. */
  absence?: FileAbsence;
  /** Said before the file's kind, under its name. */
  detail?: string | undefined;
  file: ViewerFile;
  menuExtras?: FileMenuExtras | undefined;
  onClick: () => void;
  /** How much of a downloading file is here, 0 to 100 (`fileAbsenceLabel`). */
  percent?: number;
  /** The service the file is on its way from (`fileAbsenceLabel`). */
  service: NamedCloudService;
  /** In bytes, once it is known. */
  size?: number;
}) {
  const isMissing = absence === "missing";
  const { filename, hostPath } = file;
  const dragProps = useFileDrag(file);
  const fileActions = useFileActionVisibility(file);
  const hasFileActions =
    fileActions.showCopy ||
    fileActions.showDownload ||
    fileActions.showOpen ||
    fileActions.showReveal;
  const prefetchOpenTarget = usePrefetchFileOpenTarget();
  const version = useContext(CardVersionContext);
  const isListRow = useContext(IsListRowContext);

  const row = (
    <div
      className={cn(
        isListRow ? LIST_ROW_CARD : ROW_CARD,
        absence !== undefined && "opacity-60",
      )}
      onClick={isMissing ? undefined : onClick}
      onMouseEnter={() => {
        if (!isMissing) {
          prefetchOpenTarget(file);
        }
      }}
      {...(isMissing ? {} : dragProps)}
    >
      {/* The row is what opens the file, and a row is not a control: without
          this it could be clicked and nothing else -- no tab stop, no name, no
          Enter. It carries no handler of its own, so a press here activates the
          same way a press on the filename does, by reaching the row's `onClick`
          on the way up. Below the text column in paint order, so the tooltip
          and the actions menu still take the pointer first. */}
      <button
        aria-label={`Open ${filename}`}
        className={ROW_CARD_CONTROL}
        disabled={isMissing}
        type="button"
      />
      <FileThumbnail file={file} isActive={false} variant="primary" />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-center text-left">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="truncate text-sm leading-5 text-foreground">
              {filename}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <span className="break-all">{hostPath}</span>
          </TooltipContent>
        </Tooltip>
        {/* One line tall and wrapping, so a size with no room beside the kind
            drops onto a line that is not shown: it is there whole or not at
            all, and never shortens the kind. */}
        <span
          className={cn(
            ROW_CARD_DETAIL,
            "flex h-4 min-w-0 flex-wrap overflow-hidden",
          )}
        >
          <span className="flex max-w-full min-w-0 items-center gap-1.5">
            {version && (
              <VersionTag
                className="h-4 rounded-[5px] px-[5px] text-[11px] font-medium text-muted-foreground"
                number={version.number}
              />
            )}
            <span className="truncate">
              {detail !== undefined && `${detail} · `}
              {absence === undefined
                ? getFileKindLabel(file)
                : fileAbsenceLabel(absence, service, percent)}
            </span>
          </span>
          {size !== undefined && absence === undefined && (
            <span className="whitespace-pre" data-slot="file-size">
              {" · "}
              {formatByteSize(size)}
            </span>
          )}
        </span>
      </div>
      {/* No width until the row is hovered or has focus, so a name in a
          narrow grid cell has the whole row to itself until the menu is
          wanted. Collapsed rather than removed: it stays in the tab order,
          and focus reaching it is what opens it back up. Held open while
          its menu is, which the pointer has left the row to reach. */}
      {hasFileActions && !isMissing && (
        <div
          className="relative z-10 -ml-3 flex w-0 shrink-0 items-center overflow-hidden opacity-0 group-focus-within:ml-0 group-focus-within:w-auto group-focus-within:overflow-visible group-focus-within:opacity-100 group-hover:ml-0 group-hover:w-auto group-hover:opacity-100 has-data-[state=open]:ml-0 has-data-[state=open]:w-auto has-data-[state=open]:opacity-100"
          data-slot="file-row-actions"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          <ChatFileMenu extras={menuExtras} file={file} />
        </div>
      )}
      {!isMissing && <OpensArrow />}
    </div>
  );

  if (!hasFileActions || isMissing) {
    return row;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent>
        <ChatFileMenuItems
          {...menuExtras}
          file={file}
          menuComponents={contextMenuComponents}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * A drawing as a media tile: the picture Excalidraw draws of it, which is what
 * a reply naming one is handing over, over the line a picture has. It opens on
 * a click like an image; its canvas is where it is edited.
 */
function DrawingPreviewCard({
  absence,
  file,
  onClick,
  percent,
  service,
  shape,
  size,
}: {
  /** Why the file isn't here, said over the tile; a file on its way still opens. */
  absence?: FileAbsence;
  file: ViewerFile;
  onClick: () => void;
  /** How much of a downloading file is here, 0 to 100 (`fileAbsenceLabel`). */
  percent?: number;
  /** The service the file is on its way from (`fileAbsenceLabel`). */
  service: NamedCloudService;
  shape?: MediaCardShape;
  /** In bytes, once it is known. */
  size?: number;
}) {
  const isMissing = absence === "missing";

  return (
    <MediaCardShell
      bottomBar={
        absence === undefined ? undefined : (
          <AbsenceBadge absence={absence} percent={percent} service={service} />
        )
      }
      className={cn(absence !== undefined && "opacity-60")}
      disabled={isMissing}
      file={file}
      line={
        <PictureLine
          file={file}
          name={file.filename}
          size={size}
          title={file.hostPath}
        />
      }
      onClick={onClick}
      shape={shape}
    >
      <DrawingPicture
        fallback={
          <div className="flex size-full items-center justify-center">
            <FileThumbnail file={file} isActive={false} variant="primary" />
          </div>
        }
        url={file.url}
      />
    </MediaCardShell>
  );
}

/**
 * What a media tile says of a file that isn't here (`fileAbsenceLabel`),
 * over whatever the thumbnail fell back to. Always on: it is the state, not a
 * control.
 */
function AbsenceBadge({
  absence,
  percent,
  service,
}: {
  absence: FileAbsence;
  percent?: number;
  service: NamedCloudService;
}) {
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white">
      {fileAbsenceLabel(absence, service, percent)}
    </div>
  );
}
