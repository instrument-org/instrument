import { computerHiddenFilesAtom, type FileTab } from "@/client/atoms/window";
import {
  FileSystemFolderGlyph,
  formatTimestamp,
} from "@/client/components/extend/file-system";
import { isQuickLookPress } from "@/client/components/extend/file-system-keys";
import {
  ContentViewer,
  FileViewer,
  PictureViewer,
} from "@/client/components/file-viewer";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { useGuest } from "@/client/hooks/use-browser-targets";
import { useWatchedFileUrl } from "@/client/hooks/use-watched-file-url";
import { getGuestElement, onPageEdge } from "@/client/lib/browser-pool";
import { fileUrlOf } from "@/client/lib/file-url";
import { pageOfPress } from "@/client/lib/page-keyboard";
import { currentOs } from "@/client/lib/utils";
import { getFileType } from "@/client/lib/get-file-type";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { dialogMaxSize } from "@/client/hooks/use-app-zoom";
import { cn } from "@/client/lib/utils";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { HOSTED_PAGE_GROUP_PREFIX } from "@/shared/kept-state";
import {
  browserTargetOf,
  type BrowserTargetId,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { XIcon } from "@phosphor-icons/react/X";
import { useFocusScopeBranch } from "@radix-ui/react-focus-scope";
import { useQuery } from "@tanstack/react-query";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  LOOK_CONTENT_SIDES,
  type LookContent,
  lookAtAtom,
  lookContentSlotAtom,
  type LookFolder,
  type LookTarget,
} from "./look-at";
import { useHostedPage } from "./hosted-page";

/** The group a page looked at is kept under while the panel is up, off every strip. */
const QUICK_LOOK_GROUP = `${HOSTED_PAGE_GROUP_PREFIX}quick-look`;

/**
 * The window layer a looked-at page's guest is shown on: over the panel
 * (`z-45`), which is itself over the floating chats and drafts (`z-40`), and
 * under every menu and popover (`z-50`).
 */
const LOOK_GUEST_LAYER = 46;

/**
 * The panel itself: a file in its viewer (a page's file drawn live as the
 * page), over most of the window the way the Finder's Quick Look fills it.
 */
export function LookPanel({
  from,
  onClose,
  onClosed,
  onOpen,
  target,
}: {
  /**
   * The file's place on screen, a row or tile in a folder, which the panel
   * grows out of and goes back into. Asked again on the way out, since the
   * selection can have moved while the panel was up.
   */
  from?: () => Element | null;
  onClose: () => void;
  /** Once the panel has gone: where the keyboard goes back to. */
  onClosed?: () => void;
  /** Opens the file where its folder opens files, for a panel opened from a folder. */
  onOpen?: (tab: FileTab) => void;
  target: LookTarget | null;
}) {
  const open = target !== null;
  // The file stays in the panel while it goes, so it shrinks away with the
  // file in it rather than empty. A page's file does not: its page is drawn
  // over the panel rather than in it, and goes the moment the panel does.
  const [last, setLast] = useState(target);
  if (target !== null && target !== last) {
    setLast(target);
  }
  const shown =
    target ??
    (last && !(last.kind === "file" && isPageFile(last.tab.name))
      ? last
      : null);
  const file = shown?.kind === "file" ? shown.tab : null;
  const folder = shown?.kind === "folder" ? shown.folder : null;
  const picture = shown?.kind === "picture" ? shown.picture : null;
  const part = shown?.kind === "content" ? shown.content : null;
  // Watched while the panel is up, so a write shows in it.
  const fileUrl = useWatchedFileUrl(file?.hostPath);
  const pageUrl =
    file && open && isPageFile(file.name)
      ? fileUrlOf(file.hostPath)
      : undefined;
  const { page, pageTarget } = useLookedAtPage(pageUrl);

  const [measured, setMeasured] = useState<MediaShape | null>(null);
  const mediaShape =
    measured && measured.source === (file?.hostPath ?? picture?.url)
      ? measured
      : null;
  // Read from the element's own callbacks, which are made once per panel.
  const latest = useRef({ file, from, pageUrl, shown });
  useLayoutEffect(() => {
    latest.current = { file, from, pageUrl, shown };
  });
  const content = useRef<HTMLDivElement | null>(null);
  const setContent = (node: HTMLDivElement | null) => {
    content.current = node;
    if (!node) {
      return;
    }
    if (latest.current.pageUrl === undefined) {
      flyFrom(node, latest.current.from?.(), "enter");
    }
    // Media events do not bubble, so the panel catches them on the way down.
    node.addEventListener(
      "loadedmetadata",
      (event) => {
        const element = event.target;
        const hostPath = latest.current.file?.hostPath;
        if (
          !(element instanceof HTMLVideoElement) ||
          !hostPath ||
          element.videoWidth === 0 ||
          element.videoHeight === 0
        ) {
          return;
        }
        setMeasured({
          aspect: element.videoWidth / element.videoHeight,
          // The head and edges around the video, which the panel adds to the
          // video's own height.
          chrome: node.offsetHeight - element.offsetHeight,
          sides: 0,
          source: hostPath,
          width: element.videoWidth,
        });
      },
      true,
    );
    // A picture with no file behind it (a diagram, a pasted or web image)
    // gives the panel its shape too, fitted to the room the viewer keeps for
    // it inside its padding.
    node.addEventListener(
      "load",
      (event) => {
        const element = event.target;
        const looked = latest.current.shown;
        const room =
          element instanceof HTMLImageElement
            ? element.closest("[data-picture-keys]")
            : null;
        if (
          !(element instanceof HTMLImageElement) ||
          !(room instanceof HTMLElement) ||
          looked?.kind !== "picture" ||
          element.naturalWidth === 0 ||
          element.naturalHeight === 0
        ) {
          return;
        }
        const padding = getComputedStyle(room);
        const inner = {
          height:
            room.clientHeight -
            Number.parseFloat(padding.paddingTop) -
            Number.parseFloat(padding.paddingBottom),
          width:
            room.clientWidth -
            Number.parseFloat(padding.paddingLeft) -
            Number.parseFloat(padding.paddingRight),
        };
        setMeasured({
          aspect: element.naturalWidth / element.naturalHeight,
          chrome: node.offsetHeight - inner.height,
          sides: node.offsetWidth - inner.width,
          source: looked.picture.url,
          width: element.naturalWidth,
        });
      },
      true,
    );
  };
  useLayoutEffect(() => {
    const node = content.current;
    if (!open && node && latest.current.shown) {
      flyFrom(node, latest.current.from?.(), "exit");
    }
  }, [open]);

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent
        // Over the floating chats and drafts (`z-40`), which otherwise win
        // the tie from later in the window, and under the menus (`z-50`),
        // with the page's guest a layer over the panel.
        // Grown out of the file's place by `flyFrom`, and only faded with
        // none to grow from or for a page: a page is drawn over the panel's
        // box where it is measured, and a box still growing would put the
        // page where the panel is not yet.
        className={cn(
          "z-45 gap-0 p-0 ease-[cubic-bezier(0.2,0.8,0.2,1)] outline-none [--guest-bottom-radius:var(--radius-3xl)] data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100",
          // A folder's card and a part of a message are as tall as what they
          // say, and a part too long for the panel scrolls under its title.
          folder ? null : part ? "flex flex-col" : "h-full",
        )}
        // Most of the window, the way Quick Look fills it, whatever the zoom.
        maxHeight={LOOK_HEIGHT}
        // A document's shape rather than the window's: on a wide screen
        // the panel would otherwise stretch a page into a banner. A video
        // or a picture takes its own shape, the way the Finder's Quick Look
        // sizes one, and a part of a message its own width, up to the window's.
        maxWidth={
          folder
            ? "30rem"
            : part?.width
              ? `max(${LOOK_MIN_WIDTH}, ${part.width + LOOK_CONTENT_SIDES}px)`
              : mediaShape
                ? mediaWidth(mediaShape)
                : "min(calc(88vw / var(--content-zoom)), calc(85vh * 1.25 / var(--content-zoom)), 64rem)"
        }
        ref={setContent}
        {...(mediaShape ? { style: { height: mediaHeight(mediaShape) } } : {})}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed?.();
        }}
        // Focus stays on the panel itself rather than moving to the first
        // control in it, so Space puts the panel away instead of pressing
        // whatever button it landed on, the way a second Space does in the
        // Finder. Caught on the way down, before any control sees it.
        // K plays and pauses the video or sound in the panel wherever the
        // keyboard is in it, as the player's own K does; caught here so the
        // player's K does not count the same press twice.
        onKeyDownCapture={(event) => {
          if (isTypingTarget(event.target)) {
            return;
          }
          if (isQuickLookPress(event, currentOs())) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
            return;
          }
          const media = event.currentTarget.querySelector("video, audio");
          if (
            event.key.toLowerCase() === "k" &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            media instanceof HTMLMediaElement
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (media.paused) {
              void media.play().catch(() => undefined);
            } else {
              media.pause();
            }
          }
        }}
        // A press in the page drawn over the panel reaches the window as a
        // press on nothing (`pagePressed`), which is the panel's own.
        onPointerDownOutside={(event) => {
          if (
            pageTarget !== undefined &&
            pageOfPress(event.detail.originalEvent) === pageTarget
          ) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus();
          }
        }}
        overlayClassName="z-45"
        // The viewer's own head closes it, beside the file's actions.
        showCloseButton={false}
      >
        <PageInPanel onClose={onClose} target={pageTarget} />
        <DialogTitle className="sr-only">
          {(file ?? folder)?.name ??
            picture?.filename ??
            part?.title ??
            "Preview"}
        </DialogTitle>
        {folder ? <FolderCard folder={folder} onClose={onClose} /> : null}
        {picture ? (
          <PictureViewer
            key={picture.url}
            onClose={onClose}
            picture={picture}
          />
        ) : null}
        {part ? (
          <ContentInPanel content={part} key={part.id} onClose={onClose} />
        ) : null}
        {file && fileUrl !== undefined ? (
          <FileViewer
            autoPlay
            className="h-full"
            file={{
              filename: file.name,
              hostPath: file.hostPath,
              url: fileUrl,
            }}
            key={file.hostPath}
            onClose={onClose}
            {...(onOpen
              ? {
                  onOpen: () => {
                    onOpen(file);
                  },
                }
              : {})}
            // A page's file is looked at as the page itself, live, the way
            // the tab opening it shows it.
            {...(page ? { page } : {})}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Room for a part of a message, which the message fills (`LookedAtContent`). */
function ContentInPanel({
  content,
  onClose,
}: {
  content: LookContent;
  onClose: () => void;
}) {
  const setSlot = useSetAtom(lookContentSlotAtom);
  return (
    <ContentViewer
      bodyRef={(node) => {
        if (!node) {
          return undefined;
        }
        setSlot({ element: node, id: content.id });
        return () => {
          setSlot(null);
        };
      }}
      onClose={onClose}
      title={content.title}
    />
  );
}

/**
 * A folder, the way the Finder's Quick Look shows one: its icon beside its
 * name, how many items it has and when it was last changed. Its size is
 * left out, since knowing it means walking everything inside.
 */
function FolderCard({
  folder,
  onClose,
}: {
  folder: LookFolder;
  onClose: () => void;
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
  return (
    <div className="relative flex items-center gap-5 p-6 pr-12">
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
            : `${count.toLocaleString()}${data?.kind === "listing" && data.truncated ? "+" : ""} ${count === 1 ? "item" : "items"}`}
        </div>
        {modified ? (
          <div className="text-sm text-muted-foreground">
            Modified {modified}
          </div>
        ) : null}
      </div>
      <Button
        aria-label="Close"
        className="absolute top-3 right-3"
        onClick={onClose}
        size="icon-sm"
        variant="ghost"
      >
        <XIcon className="size-4" />
      </Button>
    </div>
  );
}

const LOOK_HEIGHT = "calc(85vh / var(--content-zoom))";

/** Narrower than this, the head's name and actions would not fit. */
const LOOK_MIN_WIDTH = "28rem";

function isPageFile(name: string) {
  return getFileType({ filename: name }) === "html";
}

/** A video's or a picture's own shape, once it has loaded enough to say. */
type MediaShape = {
  aspect: number;
  /** The panel's height around it: the head, the bar and any padding. */
  chrome: number;
  /** The panel's width around it. */
  sides: number;
  /** The file's path, or the picture's address. */
  source: string;
  width: number;
};

/**
 * The panel's width for a video or a picture: its own width, or less where
 * the window is too small for it, so the panel is its shape with no bands
 * around it.
 */
function mediaWidth({ aspect, chrome, sides, width }: MediaShape) {
  const height = dialogMaxSize("height", LOOK_HEIGHT);
  return `max(${LOOK_MIN_WIDTH}, min(calc(88vw / var(--content-zoom)), ${width + sides}px, calc((${height} - ${chrome}px) * ${aspect} + ${sides}px)))`;
}

/** The panel's height for a video or a picture, matching `mediaWidth`. */
function mediaHeight({ aspect, chrome, sides, width }: MediaShape) {
  const most = dialogMaxSize("width", "calc(88vw / var(--content-zoom))");
  return `min(${dialogMaxSize("height", LOOK_HEIGHT)}, calc(${chrome}px + (min(${most}, ${width + sides}px) - ${sides}px) / ${aspect}))`;
}

/**
 * Sets the panel's enter or exit animation to grow out of, or shrink back
 * into, the file's icon on screen, the way the Finder's Quick Look does.
 * The dialog's own animation reads these, so it stays one transform and
 * opacity animation; with no place on screen to go to it only fades.
 */
function flyFrom(
  panel: HTMLElement,
  place: Element | null | undefined,
  phase: "enter" | "exit",
) {
  const prefix = `--tw-${phase}`;
  for (const name of ["translate-x", "translate-y", "scale"]) {
    panel.style.removeProperty(`${prefix}-${name}`);
  }
  if (!place?.isConnected) {
    return;
  }
  // The icon or thumbnail in the row rather than the whole row, which in a
  // list is a long thin strip.
  const icon = place.querySelector("img, svg") ?? place;
  const start = icon.getBoundingClientRect();
  const end = panel.getBoundingClientRect();
  const onScreen =
    start.width > 0 &&
    start.bottom > 0 &&
    start.right > 0 &&
    start.top < window.innerHeight &&
    start.left < window.innerWidth;
  if (!onScreen || end.width === 0 || panel.offsetWidth === 0) {
    return;
  }
  // The rects are on-screen px, and the panel's transform is in its own
  // layout px, which the app's zoom scales.
  const zoom = end.width / panel.offsetWidth;
  const x = (start.left + start.width / 2 - (end.left + end.width / 2)) / zoom;
  const y = (start.top + start.height / 2 - (end.top + end.height / 2)) / zoom;
  panel.style.setProperty(`${prefix}-translate-x`, `${x}px`);
  panel.style.setProperty(`${prefix}-translate-y`, `${y}px`);
  panel.style.setProperty(
    `${prefix}-scale`,
    String(Math.max(start.width / end.width, start.height / end.height)),
  );
}

/** The window's panel, for what `lookAtAtom` asks it to show. Mounted once. */
export function WindowLook() {
  const [target, setTarget] = useAtom(lookAtAtom);
  return (
    <LookPanel
      onClose={() => {
        setTarget(null);
      }}
      target={target}
    />
  );
}

/**
 * The page under the panel drawn live, a page's file or a site: a page tab
 * in a group of its own, drawn into the slot the viewer gives it on the layer over the panel,
 * and closed as the panel moves off it or goes.
 */
function useLookedAtPage(url: string | undefined): {
  page: ReactNode;
  pageTarget: BrowserTargetId | undefined;
} {
  const { setSlot, tabId } = useHostedPage({
    group: QUICK_LOOK_GROUP,
    host: {
      chrome: false,
      insideOverlay: true,
      isActive: true,
      layer: LOOK_GUEST_LAYER,
    },
    url,
  });
  return {
    page:
      url === undefined ? undefined : <div className="h-full" ref={setSlot} />,
    pageTarget: tabId === undefined ? undefined : browserTargetOf(tabId),
  };
}

/**
 * The page drawn over the panel counted as part of it, so the keyboard stays
 * in the page once a press puts it there. Its guest stands on the body,
 * outside the panel, where the panel's focus trap would take the keyboard
 * straight back. Escape the page has no use for puts the panel away, as it
 * does with the keyboard on the panel.
 */
function PageInPanel({
  onClose,
  target,
}: {
  onClose: () => void;
  target: BrowserTargetId | undefined;
}) {
  const guest = useGuest(target);
  useFocusScopeBranch(
    guest && target !== undefined ? getGuestElement(target) : null,
  );
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (target === undefined) {
      return;
    }
    return onPageEdge(target, (edge) => {
      if (edge === "escape") {
        close();
      }
    });
  }, [target]);
  return null;
}
