import { useShownSince } from "@/client/hooks/use-shown-since";
import { shownName } from "@instrument-org/shared";
import { displayLocale } from "@/client/lib/display-locale";
import { CHATS_HREF, computerHiddenFilesAtom } from "@/client/atoms/window";
import { useFilesHandedOver } from "@/client/hooks/use-files-handed-over";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import {
  formatByteSize,
  formatDateSpan,
  formatTimestamp,
} from "@/client/components/extend/file-system-format";
import { itemKindLabel } from "@/client/components/extend/file-system-kinds";
import { FolderTrail } from "@/client/components/folder-trail";
import { Skeleton } from "@/client/components/ui/skeleton";
import { OpenTargetIcon } from "@/client/components/open-target-icon";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { useFileOpenControl } from "@/client/hooks/use-file-open-control";
import { useTheme } from "@/client/components/theme-provider";
import { useWatchedFileUrl } from "@/client/hooks/use-watched-file-url";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { getFileType } from "@/shared/get-file-type";
import { onUnusedEscape } from "@/client/lib/browser-pool";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { placeCaretAfterPress } from "@/client/lib/keyboard-home";
import {
  answerCommands,
  isLayerUp,
  isOnSideWithoutKeyboard,
} from "@/client/lib/keyboard-place";
import { cn, currentOs } from "@/client/lib/utils";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { rpcClient } from "@/client/rpc/client";
import { macosAsksBeforeReading } from "@/shared/macos-guarded-folders";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { CircleNotchIcon } from "@phosphor-icons/react/CircleNotch";
import { XIcon } from "@phosphor-icons/react/X";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { parentFolderOf } from "@/shared/window/host-path";
import { chatListOptions } from "./chat-list-query";
import { useWindow } from "./context";
import { FileStack, stackOf } from "./file-stack";
import { useFileInfoAsk } from "./file-info-asks";
import { useGroupTab, useTabStanding } from "./group-tab";
import { useWindowTabsChange } from "./window-tabs";

/** One file or folder the card can say something about, as its row has it. */
export type FileInfoItem = {
  contentType?: string;
  createdAt?: string;
  glyphSrc?: string;
  hostPath: string;
  /** The file's own icon, an app's, which stands in for a picture of it. */
  iconImageUrl?: string;
  /** A folder the system shows as one file: an app, a Pages document. */
  isPackage?: boolean;
  kind: "file" | "folder";
  kindLabel: string;
  modifiedAt?: string;
  name: string;
  previewImageUrl?: string;
  size?: number;
};

/** The files that give themselves a title: pages and Markdown. */
export const TITLED_NAME = /\.(?:x?html?|markdown|mdx?)$/i;

/**
 * The Info key on a selected file or folder, showing what is known about it in
 * a small card at the screen's corner. Nothing behind it is dimmed and the
 * keyboard stays where it was, so the arrows go on walking the folder and the
 * card follows what they land on, with the file still in view.
 *
 * What a menu in the tab asked Info for (`useFileInfoAsk`) comes ahead of
 * these, until the tab shows something else. The card is its tab's: each side
 * of a split has its own, and the Info key and Esc reach the one on the side
 * with the keyboard.
 *
 * `file` is the file open on screen, which the card is about when nothing is
 * selected or the file's own menu asked; `belowRow` says the screen's row is
 * inside what the card floats over.
 */
export function useFileInfo({
  belowRow,
  element,
  file,
  folder,
}: {
  belowRow: boolean;
  /** The screen, which answers the window's Info for its side (`commandTarget`). */
  element: Element | null;
  file?: string | undefined;
  /** The folder on screen, which the card is about when nothing is open or selected, as the Finder's is. */
  folder?: string | undefined;
}): {
  /** Rendered inside the screen, which it floats over. */
  card: ReactNode;
  /** Whether Esc put the card away, for a handler that would otherwise use it. */
  closeOnEscape: (event: KeyboardEvent) => boolean;
  /** Puts the card up over the open file, from that file's own menu. */
  openOnFile: () => void;
  /** Spread onto the folder browser. */
  props: {
    onInfoSelection: (items: FileInfoItem[]) => void;
    onInfoShow: (items: FileInfoItem[]) => void;
  };
} {
  const isActiveTab = useIsActiveTab();
  const { asked, putAway } = useFileInfoAsk();
  const [isOpen, setOpen] = useState(false);
  const [selection, setSelection] = useState<FileInfoItem[]>([]);
  // The path the card was put up on by a person, which macOS may be asked
  // about. One the selection merely passed over is not (`FolderInfo`).
  const [askedFor, setAskedFor] = useState<string>();
  const [isOnFile, setOnFile] = useState(false);
  // The selection moving hands the card back to it.
  const [seenSelection, setSeenSelection] = useState(selection);
  if (seenSelection !== selection) {
    setSeenSelection(selection);
    setOnFile(false);
  }
  const showsFile = file !== undefined && (isOnFile || selection.length === 0);
  const showsFolder =
    !showsFile && selection.length === 0 && folder !== undefined;
  const fileItem = useFileItem(
    asked?.hostPath ??
      (isOpen && showsFile ? file : isOpen && showsFolder ? folder : undefined),
  );
  const items = asked
    ? [
        asked.kind === "folder"
          ? folderItem(asked.hostPath, fileItem)
          : (fileItem ?? bareItem(asked.hostPath)),
      ]
    : showsFile
      ? [fileItem ?? bareItem(file)]
      : showsFolder
        ? [folderItem(folder, fileItem)]
        : selection;
  const isAsked = asked !== undefined;
  const isShown = isAsked || (isOpen && items.length > 0);
  const close = () => {
    putAway();
    setOpen(false);
  };

  // The window's Info, read when it comes, so a press reads what is selected now.
  const toggle = useEffectEvent(() => {
    // A key a field left alone is still that field's to ignore.
    if (isTypingTarget(document.activeElement)) {
      return;
    }
    if (isShown) {
      close();
      return;
    }
    setAskedFor(items[0]?.hostPath);
    setOpen(items.length > 0);
  });
  useEffect(() => {
    if (!element || !isActiveTab) {
      return;
    }
    return answerCommands({
      answers: {
        fileInfo: () => {
          toggle();
        },
      },
      element: () => element,
    });
  }, [element, isActiveTab]);

  const isOnKeyboardSide = () =>
    element === null || !isOnSideWithoutKeyboard(element);
  const closeOnEscape = (event: KeyboardEvent) => {
    if (
      !isShown ||
      !isOnKeyboardSide() ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.isComposing ||
      // In a chat the caret is nearly always in the reply box.
      (!isAsked && isTypingTarget(event.target))
    ) {
      return false;
    }
    event.preventDefault();
    close();
    return true;
  };
  // Esc from wherever the keyboard is, once anything nearer has had its say. A
  // card a menu asked for takes it ahead of what it floats over (a chat's
  // Stop, the reply box's own), with no menu or dialog up over both.
  useEffect(() => {
    if (!isShown || !isActiveTab) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isAsked && isLayerUp()) {
        return;
      }
      if (closeOnEscape(event) && isAsked) {
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, isAsked);
    const stopHearingPages = onUnusedEscape(() => {
      if (!isOnKeyboardSide()) {
        return false;
      }
      close();
      return true;
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, isAsked);
      stopHearingPages();
    };
  });

  return {
    card:
      isShown && isActiveTab ? (
        <FileInfoCard
          askedFor={asked?.hostPath ?? askedFor}
          className={belowRow ? "top-12" : "top-3"}
          items={items}
          onClose={close}
        />
      ) : null,
    closeOnEscape,
    openOnFile: () => {
      putAway();
      setOnFile(true);
      setAskedFor(file);
      setOpen(true);
    },
    props: {
      onInfoSelection: setSelection,
      onInfoShow: (shown) => {
        putAway();
        setSelection(shown);
        setAskedFor(shown[0]?.hostPath);
        setOpen(shown.length > 0);
      },
    },
  };
}

/**
 * The Info card of a tab with no file or folder of its own to say it about (a
 * chat, History, a web page), up while a menu's ask is. Files draws its own.
 */
export function TabFileInfo() {
  const { asked } = useFileInfoAsk();
  // Mounted only then, so the Info command is grayed with nothing to show.
  return asked ? <AskedFileInfo /> : null;
}

function AskedFileInfo() {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const { card } = useFileInfo({ belowRow: true, element });
  return (
    <div className="pointer-events-none absolute inset-0" ref={setElement}>
      {card}
    </div>
  );
}

/** The folder a file or folder is in, a drive's or a share's top as it is written. */
function whereIs(hostPath: string) {
  return parentFolderOf(hostPath) ?? hostPath;
}

function bareItem(hostPath: string): FileInfoItem {
  const name = shownName(hostPath);
  return {
    hostPath,
    kind: "file",
    kindLabel: itemKindLabel({ name }),
    name,
  };
}

/** A folder, by its path and what its listing says of it. */
function folderItem(
  hostPath: string,
  listed: FileInfoItem | undefined,
): FileInfoItem {
  return {
    ...(listed ?? bareItem(hostPath)),
    kind: "folder",
    kindLabel: "Folder",
  };
}

/** The open file, read from the listing of the folder it is in. */
function useFileItem(hostPath: string | undefined) {
  const listing = useQuery(
    computerFolderOptions(
      hostPath ? { id: WINDOW_ID, path: whereIs(hostPath) } : skipToken,
    ),
  );
  const entry =
    listing.data?.kind === "listing"
      ? listing.data.entries.find(({ path }) => path === hostPath)
      : undefined;
  if (!hostPath || !entry) {
    return undefined;
  }
  return {
    ...bareItem(hostPath),
    ...(entry.mimeType ? { contentType: entry.mimeType } : {}),
    ...(entry.createdAt === undefined
      ? {}
      : { createdAt: new Date(entry.createdAt).toISOString() }),
    kindLabel: itemKindLabel({
      name: entry.name,
      ...(entry.mimeType ? { contentType: entry.mimeType } : {}),
    }),
    ...(entry.modifiedAt === undefined
      ? {}
      : { modifiedAt: new Date(entry.modifiedAt).toISOString() }),
    ...(entry.kind === "file" ? { size: entry.size } : {}),
  } satisfies FileInfoItem;
}

/**
 * What Info says about a file or folder named by its path, for a place that
 * shows one beside a list rather than over a folder (Activity's details):
 * a file's picture large, as the system draws it, then the card's own
 * header and rows, without the card. A path with nothing at it any more
 * says so under its name, and where it was.
 */
export function PathInfo({
  hostPath,
  kind,
}: {
  hostPath: string;
  kind: "file" | "folder";
}) {
  const listing = useQuery(
    computerFolderOptions({ id: WINDOW_ID, path: whereIs(hostPath) }),
  );
  const item = useFileItem(hostPath);
  const name = shownName(hostPath);
  const picture =
    kind === "file" ? (
      // Asked for as of when it is shown, so the address does not change as
      // the file's details arrive and the picture loads once.
      <LargePicture hostPath={hostPath} name={name} />
    ) : null;
  if (item) {
    return (
      <>
        {picture}
        {kind === "folder" ? (
          <FolderInfo
            isAskedFor={false}
            item={{ ...item, kind: "folder", kindLabel: "Folder" }}
          />
        ) : (
          <FileInfo item={item} />
        )}
      </>
    );
  }
  // Read for the first time: the same shapes as what comes, so moving
  // from row to row never jumps.
  if (listing.isPending) {
    return (
      <>
        {picture}
        <div className="flex items-center gap-3 border-b border-border p-3 pr-9">
          <Skeleton className="size-11 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
        <div className="space-y-3 px-3 py-3">
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      </>
    );
  }
  return (
    <InfoFrame
      name={name}
      picture={
        kind === "folder" ? (
          <FileSystemFolderGlyph className="size-11" />
        ) : (
          <FileTypeIcon className="size-9" fileName={name} />
        )
      }
      sub="Can’t be found"
    >
      <WhereRow hostPath={hostPath} />
    </InfoFrame>
  );
}

/**
 * A file as the system draws it, large: a picture, a PDF's first page, a
 * page as a page. A file with no picture shows its kind's icon instead.
 */
function LargePicture({ hostPath, name }: { hostPath: string; name: string }) {
  const { resolvedTheme } = useTheme();
  const url = getComputerThumbnailUrl({
    hostPath,
    size: 512,
    theme: resolvedTheme === "dark" ? "dark" : "light",
    version: useShownSince(),
  });
  const [failed, setFailed] = useState<string | undefined>();
  const [loaded, setLoaded] = useState<string | undefined>();
  return (
    <div className="flex h-52 shrink-0 items-center justify-center overflow-hidden border-b border-border bg-foreground/3 p-4">
      {url && failed !== url ? (
        <img
          alt=""
          // Shown once whole, over the box's own ground, so a picture never
          // draws in part way.
          className={cn(
            "h-auto max-h-full w-auto max-w-full min-w-0 rounded-sm object-contain shadow-sm ring-1 ring-black/10",
            loaded !== url && "invisible",
          )}
          draggable={false}
          onError={() => {
            setFailed(url);
          }}
          onLoad={() => {
            setLoaded(url);
          }}
          src={url}
        />
      ) : (
        <FileTypeIcon className="size-16" fileName={name} />
      )}
    </div>
  );
}

/**
 * The card, at the corner of the box around it. A web page in the tab is
 * drawn over the whole of the tab's own stack, so the card is drawn from the
 * window's top, over a mark left in the tab that it follows.
 */
function FileInfoCard({
  askedFor,
  className,
  items,
  onClose,
}: {
  askedFor: string | undefined;
  className: string;
  items: FileInfoItem[];
  onClose: () => void;
}) {
  const [only] = items;
  const anchor = `--file-info-${useId().replaceAll(/\W/g, "")}`;
  const mark = useRef<HTMLDivElement>(null);
  const groupTab = useGroupTab();
  const { hasKeyboard } = useTabStanding();
  const changeTabs = useWindowTabsChange();
  const card = (
    <aside
      aria-label="Info"
      className={cn(
        "pointer-events-auto absolute right-3 flex max-h-[calc(100%-4rem)] w-74 flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-float-md",
        className,
      )}
      // A press in the card is a press on its side, which hears nothing from
      // outside its own tree: it gives the side the keyboard and leaves the
      // caret in it.
      onPointerDown={() => {
        if (groupTab && !hasKeyboard) {
          changeTabs("selectTab", groupTab.id);
        }
      }}
      onPointerUp={() => {
        const side =
          mark.current?.closest<HTMLElement>("[data-group-side]") ?? null;
        if (side) {
          placeCaretAfterPress(side);
        }
      }}
    >
      {items.length > 1 || !only ? (
        <SeveralInfo items={items} />
      ) : only.kind === "folder" ? (
        <FolderInfo
          isAskedFor={askedFor === only.hostPath}
          item={only}
          key={only.hostPath}
        />
      ) : (
        <FileInfo item={only} key={only.hostPath} />
      )}
      <button
        aria-label="Close"
        className="absolute top-2 right-2 grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={onClose}
        type="button"
      >
        <XIcon className="size-3.5" />
      </button>
    </aside>
  );
  return (
    <>
      <div
        className="pointer-events-none absolute inset-0"
        ref={mark}
        style={{ anchorName: anchor }}
      />
      {createPortal(
        <div
          className="pointer-events-none fixed z-(--layer-float)"
          style={{
            bottom: "anchor(bottom)",
            left: "anchor(left)",
            positionAnchor: anchor,
            right: "anchor(right)",
            top: "anchor(top)",
          }}
        >
          {card}
        </div>,
        document.body,
      )}
    </>
  );
}

function FileInfo({ item }: { item: FileInfoItem }) {
  const type = getFileType({ filename: item.name });
  const probe = useQuery(
    rpcClient.files.probeMedia.queryOptions({
      input:
        type === "audio" || type === "video"
          ? { path: item.hostPath }
          : skipToken,
      retry: false,
    }),
  );
  // A vector's natural size is whatever the browser made up for it.
  const isRaster = type === "image" && !/\.svgz?$/i.test(item.name);
  const imageUrl = useWatchedFileUrl(isRaster ? item.hostPath : undefined);
  const headSize = useQuery(
    rpcClient.files.pictureSize.queryOptions({
      input: imageUrl ? { path: item.hostPath, version: imageUrl } : skipToken,
      retry: false,
    }),
  );
  // Decoded only where the file's head did not say (a HEIC photo, a kind
  // not read that way), since that loads the whole picture.
  const imageShape = useImageShape(
    headSize.isFetched && !headSize.data ? imageUrl : undefined,
  );
  const shape = type === "image" ? (headSize.data ?? imageShape) : probe.data;
  const packageSize = useQuery({
    ...rpcClient.files.folderSize.queryOptions({
      input: item.isPackage ? { path: item.hostPath } : skipToken,
      retry: false,
    }),
    refetchOnWindowFocus: false,
  });
  const opens = useFileOpenControl(
    { hostPath: item.hostPath },
    { loadCandidates: false },
  );
  const titles = useQuery(
    rpcClient.workspace.computer.titles.queryOptions({
      input: TITLED_NAME.test(item.name)
        ? { paths: [item.hostPath] }
        : skipToken,
      retry: false,
    }),
  );
  const title = titles.data?.[item.hostPath];
  // The picture is sized by its own shape, so until it has loaded it is drawn
  // at no size and its ring shows as a speck.
  const [loadedPicture, setLoadedPicture] = useState<string>();
  return (
    <InfoFrame
      name={item.name}
      picture={
        item.previewImageUrl ? (
          <img
            alt=""
            className={cn(
              "max-h-14 max-w-11 rounded-sm object-contain shadow-xs ring-1 ring-black/10",
              loadedPicture !== item.previewImageUrl && "invisible",
            )}
            onLoad={() => {
              setLoadedPicture(item.previewImageUrl);
            }}
            src={item.previewImageUrl}
          />
        ) : (
          <FileTypeIcon
            className="size-9"
            {...(item.contentType ? { contentType: item.contentType } : {})}
            fileName={item.name}
          />
        )
      }
      sub={item.kindLabel}
    >
      {title ? <InfoRow label="Title">{title}</InfoRow> : null}
      {item.size !== undefined ? (
        <InfoRow label="Size">{sizeWords(item.size)}</InfoRow>
      ) : item.isPackage ? (
        <InfoRow label="Size">
          <WalkedSize
            data={packageSize.data}
            isFetching={packageSize.isFetching}
          />
        </InfoRow>
      ) : null}
      {shape?.width && shape.height && type !== "audio" ? (
        <InfoRow label="Dimensions">
          {shape.width} × {shape.height}
        </InfoRow>
      ) : null}
      {probe.data?.durationSeconds ? (
        <InfoRow label="Duration">{clock(probe.data.durationSeconds)}</InfoRow>
      ) : null}
      <WhereRow hostPath={item.hostPath} />
      <ChatsRow hostPath={item.hostPath} />
      <DateRows item={item} />
      {opens.appName && !item.isPackage ? (
        <InfoRow label="Opens with">
          {/* The app named is a way to open it there, as a click on it says. */}
          <button
            className="-mx-1 flex max-w-full min-w-0 items-center gap-1.5 rounded px-1 hover:bg-accent"
            onClick={opens.open}
            title={opens.openLabel}
            type="button"
          >
            <OpenTargetIcon
              className="size-3.5 shrink-0"
              file={{ hostPath: item.hostPath }}
            />
            <span className="truncate">{opens.appName}</span>
          </button>
        </InfoRow>
      ) : null}
    </InfoFrame>
  );
}

/**
 * A picture's shape as the browser decodes and shows it, turned the way its
 * own data says to, which a stream reader does not tell for a rotated photo or
 * a tiled HEIC. Nothing for a picture the browser cannot decode.
 */
function useImageShape(url: string | undefined) {
  const [shape, setShape] = useState<{ height: number; width: number }>();
  useEffect(() => {
    if (!url) {
      return;
    }
    const image = new Image();
    image.onload = () => {
      setShape({ height: image.naturalHeight, width: image.naturalWidth });
    };
    image.src = url;
    return () => {
      image.onload = null;
      // Stops a large or far-off picture nobody is looking at any more.
      image.src = "";
    };
  }, [url]);
  return shape;
}

const CANT_BE_READ = "Can’t be read";

function FolderInfo({
  isAskedFor,
  item,
}: {
  isAskedFor: boolean;
  item: FileInfoItem;
}) {
  // A selection walking past a folder macOS asks about is no reason to put its
  // prompt up, so one the card only followed onto waits to be asked for.
  const [isCalculating, setCalculating] = useState(false);
  const mayRead =
    isAskedFor ||
    isCalculating ||
    !macosAsksBeforeReading(item.hostPath, {
      home: window.api.homeDir,
      os: currentOs(),
    });
  const listing = useQuery(
    computerFolderOptions(
      mayRead ? { id: WINDOW_ID, path: item.hostPath } : skipToken,
    ),
  );
  // Walks the folder for as long as the card is on it: moving on or closing
  // the card ends the query, and with it the walk.
  const size = useQuery({
    ...rpcClient.files.folderSize.queryOptions({
      input: mayRead ? { path: item.hostPath } : skipToken,
      retry: false,
    }),
    refetchOnWindowFocus: false,
  });
  const showHidden = useAtomValue(computerHiddenFilesAtom);
  const count =
    listing.data?.kind === "listing"
      ? listing.data.entries.filter((entry) => showHidden || !entry.hidden)
          .length
      : undefined;
  const isRefused = listing.data?.kind === "refused" || listing.isError;
  return (
    <InfoFrame
      name={item.name}
      picture={
        <FileSystemFolderGlyph
          className="size-11"
          {...(item.glyphSrc ? { src: item.glyphSrc } : {})}
        />
      }
      sub={item.kindLabel}
    >
      {mayRead ? (
        <InfoRow label="Items">
          {isRefused ? (
            <Quiet>{CANT_BE_READ}</Quiet>
          ) : count === undefined ? (
            <Calculating />
          ) : (
            `${count.toLocaleString(displayLocale)}${listing.data?.kind === "listing" && listing.data.truncated ? "+" : ""} ${count === 1 ? "item" : "items"}`
          )}
        </InfoRow>
      ) : null}
      <InfoRow label="Size">
        {!mayRead ? (
          <button
            className="text-brand-600 hover:underline dark:text-brand-400"
            onClick={() => {
              setCalculating(true);
            }}
            type="button"
          >
            Calculate
          </button>
        ) : isRefused ? (
          <Quiet>{CANT_BE_READ}</Quiet>
        ) : (
          <WalkedSize data={size.data} isFetching={size.isFetching} />
        )}
      </InfoRow>
      <WhereRow hostPath={item.hostPath} />
      <DateRows item={item} />
    </InfoFrame>
  );
}

/** A size that took a walk: what it found, or that it is still looking, never an older answer. */
function WalkedSize({
  data,
  isFetching,
}: {
  data?: { bytes: number; complete: boolean } | null;
  isFetching: boolean;
}) {
  if (isFetching) {
    return <Calculating />;
  }
  if (!data) {
    return <Quiet>{CANT_BE_READ}</Quiet>;
  }
  return data.complete
    ? sizeWords(data.bytes)
    : `More than ${shortSize(data.bytes)}`;
}

/** How large several are together, from what their rows say; nothing when none of them has a size. */
export function sizeOfSeveral(items: readonly FileInfoItem[]) {
  // What takes a walk to size is said apart, rather than as nothing.
  const unsized = items.filter(({ size }) => size === undefined);
  if (unsized.length === items.length) {
    return undefined;
  }
  const bytes = shortSize(items.reduce((sum, { size = 0 }) => sum + size, 0));
  if (unsized.length === 0) {
    return `${bytes} in all`;
  }
  const noun = unsized.every(({ kind }) => kind === "folder")
    ? "folder"
    : "item";
  return `${bytes}, plus ${unsized.length} ${noun}${unsized.length === 1 ? "" : "s"}`;
}

function SeveralInfo({ items }: { items: FileInfoItem[] }) {
  const size = sizeOfSeveral(items);
  const kinds = new Map<string, number>();
  for (const { kindLabel } of items) {
    kinds.set(kindLabel, (kinds.get(kindLabel) ?? 0) + 1);
  }
  const places = new Set(items.map(({ hostPath }) => whereIs(hostPath)));
  const [place] = places;
  const modified = formatDateSpan(items.map(({ modifiedAt }) => modifiedAt));
  return (
    <InfoFrame
      name={`${items.length.toLocaleString(displayLocale)} items`}
      picture={<FileStack className="w-11" isSmall items={stackOf(items)} />}
      sub={place && places.size === 1 ? `In ${shownName(place)}` : "Selected"}
    >
      {size ? <InfoRow label="Size">{size}</InfoRow> : null}
      <InfoRow label="Kinds">
        {[...kinds]
          .map(([kind, count]) =>
            count === 1 ? `1 ${kind}` : `${count} ${kind}s`,
          )
          .join(", ")}
      </InfoRow>
      {place && places.size === 1 ? (
        <InfoRow label="Where">
          <FolderTrail path={place} wrap />
        </InfoRow>
      ) : null}
      {modified ? <InfoRow label="Modified">{modified}</InfoRow> : null}
    </InfoFrame>
  );
}

export function InfoFrame({
  children,
  name,
  picture,
  sub,
}: {
  children: ReactNode;
  name: string;
  picture: ReactNode;
  sub: string;
}) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-border p-3 pr-9">
        <span className="grid w-11 shrink-0 place-items-center">{picture}</span>
        <div className="min-w-0 select-text">
          <div className="text-sm font-medium [overflow-wrap:anywhere]">
            {name}
          </div>
          <div className="truncate text-xs text-muted-foreground">{sub}</div>
        </div>
      </div>
      <dl className="min-h-0 overflow-y-auto scroll-fade-y px-3 py-2">
        {children}
      </dl>
    </>
  );
}

export function InfoRow({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <div className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-2 py-1 text-[13px] leading-[18px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] select-text">
        {children}
      </dd>
    </div>
  );
}

function WhereRow({ hostPath }: { hostPath: string }) {
  return (
    <InfoRow label="Where">
      <FolderTrail path={whereIs(hostPath)} wrap />
    </InfoRow>
  );
}

/** The chats whose replies handed the file over, each opening that chat; nothing where none did. */
function ChatsRow({ hostPath }: { hostPath: string }) {
  const { openScreen } = useWindow();
  const ids = new Set(
    useFilesHandedOver()
      .filter((file) => file.hostPath === hostPath)
      .map((file) => file.chatId),
  );
  const { data: chats = [] } = useQuery(chatListOptions());
  const from = chats.filter((chat) => ids.has(chat.id));
  if (from.length === 0) {
    return null;
  }
  return (
    <InfoRow label={from.length === 1 ? "Chat" : "Chats"}>
      {from.map((chat) => (
        <button
          className="-mx-1 flex w-full min-w-0 items-start gap-1.5 rounded px-1 text-left hover:bg-accent"
          key={chat.id}
          onClick={() => {
            openScreen(`${CHATS_HREF}/${chat.id}`);
          }}
          type="button"
        >
          <ChatCircleIcon className="mt-0.5 size-3.5 shrink-0" />
          <span className="line-clamp-2">{chat.title}</span>
        </button>
      ))}
    </InfoRow>
  );
}

function DateRows({ item }: { item: FileInfoItem }) {
  // A system that keeps no creation date answers with the epoch.
  const created =
    item.createdAt && new Date(item.createdAt).getTime() > 0
      ? formatTimestamp(item.createdAt)
      : null;
  const modified = formatTimestamp(item.modifiedAt);
  return (
    <>
      {created ? <InfoRow label="Created">{created}</InfoRow> : null}
      {modified ? <InfoRow label="Modified">{modified}</InfoRow> : null}
    </>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

function Calculating() {
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <CircleNotchIcon className="size-3.5 animate-spin" />
      Calculating…
    </span>
  );
}

function shortSize(bytes: number) {
  return formatByteSize(bytes);
}

/** A size in the file manager's units, then its exact bytes where those differ. */
function sizeWords(bytes: number) {
  const short = shortSize(bytes);
  return short === `${bytes} bytes`
    ? short
    : `${short} (${bytes.toLocaleString(displayLocale)} bytes)`;
}

/** A length as a player shows it: `2:41`, or `1:02:41` past the hour. */
function clock(seconds: number) {
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const secondsPart = String(whole % 60).padStart(2, "0");
  return minutes < 60
    ? `${minutes}:${secondsPart}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${secondsPart}`;
}
