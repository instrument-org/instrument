import { displayLocale } from "@/client/lib/display-locale";
import {
  FILES_LIST_WIDTH_INITIAL,
  type FileTab,
  filesListWidthAtom,
} from "@/client/atoms/window";
import {
  SCREEN_SCROLL_ATTRIBUTE,
  SCREEN_SCROLL_EVENT,
  SCREEN_SCROLL_SHARE,
} from "@/client/lib/screen-scroll";
import { atom } from "jotai";
import { fileUrlOf } from "@/shared/file-url";
import { type DrawnIn } from "@/shared/kept-state";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { FileStack, type StackItem } from "./file-stack";
import { type LookTarget, lookPathOf } from "./look-at";
import {
  FolderCard,
  isPageFile,
  LookedAtFile,
  useLookedAtPage,
} from "./look-view";

/**
 * The List's preview beside its rows: what is selected, the way Quick Look
 * shows it, in a pane the folder makes room for when it is wide enough to
 * have both. A folder narrower than that is the List alone.
 */

/** The narrowest the List's rows go beside the preview, in CSS px. */
const PREVIEW_LIST_MIN_PX = 300;

/** The narrowest the preview goes; a drag stops there. */
const PREVIEW_MIN_PX = 340;

/** How wide a folder has to be for the List to have its preview beside it. */
export const PREVIEW_FOLDER_MIN_PX = PREVIEW_LIST_MIN_PX + PREVIEW_MIN_PX;

/** How wide the preview may be dragged, for a folder `width` wide. */
export function previewBounds(width: number) {
  const max = Math.max(PREVIEW_MIN_PX, width - PREVIEW_LIST_MIN_PX);
  return {
    initial: Math.min(
      max,
      Math.max(PREVIEW_MIN_PX, width - FILES_LIST_WIDTH_INITIAL),
    ),
    max,
    min: PREVIEW_MIN_PX,
  };
}

/** The preview's width in a folder `width` wide: what the rows' kept width leaves, so room the folder gains goes to the preview. */
export function previewWidthAtomOf(width: number) {
  return atom(
    (get) => width - get(filesListWidthAtom),
    (_get, set, previewWidth: number) => {
      set(filesListWidthAtom, width - previewWidth);
    },
  );
}

/** Whether a folder `width` wide, shown as `view`, has the preview beside its rows. */
export function hasPreviewRoom(view: string, width: number | undefined) {
  return (
    view === "list" && width !== undefined && width >= PREVIEW_FOLDER_MIN_PX
  );
}

/** What the preview shows: nothing picked, several, or the one picked. */
export type PreviewPick =
  | { kind: "none" }
  | {
      count: number;
      kind: "several";
      /** How large they are together, when any says. */
      size: string | undefined;
      /** The few of them drawn, the front one first. */
      stack: StackItem[];
    }
  | { kind: "look"; target: LookTarget };

function pickKey(pick: PreviewPick) {
  return pick.kind === "look"
    ? `look:${lookPathOf(pick.target)}`
    : pick.kind === "several"
      ? `several:${pick.count}`
      : "none";
}

/**
 * How long the selection rests before the preview takes it up while it moves
 * faster than that. A held arrow shows only the file it stops on, once the
 * key is let go of or rests, whatever the file. A page's file waits for the
 * rest after quick separate presses too, so walking a folder of pages loads
 * the page landed on rather than each one passed; any other file shows on
 * each separate press.
 */
const PICK_REST_MS = 150;

function isPagePick(pick: PreviewPick) {
  return (
    pick.kind === "look" &&
    pick.target.kind === "file" &&
    isPageFile(pick.target.tab.name)
  );
}

function isRowArrow(event: KeyboardEvent) {
  return event.key === "ArrowDown" || event.key === "ArrowUp";
}

/** The pick the preview shows: the latest one, once the selection rests (`PICK_REST_MS`). */
export function useRestingPick(pick: PreviewPick): PreviewPick {
  const key = pickKey(pick);
  const [shown, setShown] = useState(pick);
  const latest = useRef(pick);
  const lastChangeAt = useRef(Number.NEGATIVE_INFINITY);
  const isArrowHeld = useRef(false);
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    latest.current = pick;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isRowArrow(event)) {
        isArrowHeld.current = event.repeat;
      }
    };
    // Letting go of a held arrow shows the file it stopped on at once.
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isRowArrow(event) || !isArrowHeld.current) {
        return;
      }
      isArrowHeld.current = false;
      if (pending.current !== null) {
        window.clearTimeout(pending.current);
        pending.current = null;
        setShown(latest.current);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, []);
  useEffect(() => {
    const now = performance.now();
    const isQuick = now - lastChangeAt.current <= PICK_REST_MS;
    lastChangeAt.current = now;
    const waits =
      isArrowHeld.current || (isQuick && isPagePick(latest.current));
    const timer = window.setTimeout(
      () => {
        pending.current = null;
        setShown(latest.current);
      },
      waits ? PICK_REST_MS : 0,
    );
    pending.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (pending.current === timer) {
        pending.current = null;
      }
    };
  }, [key]);
  // The pick on screen kept current while the selection stays on it: a
  // re-read rebuilds the same item.
  return pickKey(shown) === key ? pick : shown;
}

/**
 * The preview's state for a folder's selection: what it shows, and the page
 * it draws live for a page's file. `pick` is `{ kind: "none" }` while no
 * preview is shown, which puts its page away.
 */
export function useFilesPreview({
  drawnIn,
  isActive,
  pick,
}: {
  /** The surface the preview's page is drawn in, one per Files tab. */
  drawnIn: DrawnIn;
  isActive: boolean;
  pick: PreviewPick;
}): {
  page: ReactNode;
  pageTarget: BrowserTargetId | undefined;
  /** The page's file's address, for a page's file shown. */
  pageUrl: string | undefined;
  shown: PreviewPick;
} {
  const shown = useRestingPick(pick);
  const file =
    shown.kind === "look" && shown.target.kind === "file"
      ? shown.target.tab
      : null;
  const pageUrl =
    file && isPageFile(file.name) ? fileUrlOf(file.hostPath) : undefined;
  const { page, pageTarget } = useLookedAtPage(pageUrl, {
    drawnIn,
    host: { chrome: false, isActive },
  });
  return { page, pageTarget, pageUrl, shown };
}

/** The preview's body for what it shows. */
export function FilesPreviewBody({
  onOpen,
  page,
  shown,
}: {
  onOpen: (tab: FileTab) => void;
  page: ReactNode;
  shown: PreviewPick;
}) {
  if (shown.kind === "none") {
    return <PreviewNote>No selection</PreviewNote>;
  }
  if (shown.kind === "several") {
    return (
      <div className="[container-type:size] flex h-full flex-col items-center justify-center gap-5 overflow-hidden px-6 text-center">
        <FileStack
          // As wide as the pane has room for up to 32rem, and short enough to
          // leave the words their place in a low window.
          className="w-[min(32rem,81cqw,(100cqh-8rem)*1.14)]"
          items={shown.stack}
        />
        <div className="space-y-1">
          <div className="text-base font-semibold">
            {`${shown.count.toLocaleString(displayLocale)} items`}
          </div>
          {shown.size ? (
            <div className="text-sm text-muted-foreground">{shown.size}</div>
          ) : null}
        </div>
      </div>
    );
  }
  const { target } = shown;
  if (target.kind === "folder") {
    return <FolderCard folder={target.folder} layout="stack" />;
  }
  if (target.kind === "file") {
    return (
      <LookedAtFile
        // Flush with the pane's edges: the folder's own page is the card.
        className="rounded-none shadow-none"
        file={target.tab}
        nameInRow
        onOpen={onOpen}
        {...(page ? { page } : {})}
        // The rows keep the keyboard: their ← and → skip a video or a sound
        // shown here, and Space plays and pauses it.
        playerTakesKeyboard={false}
      />
    );
  }
  return null;
}

function PreviewNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** How wide `element` is, in CSS px, as it changes; undefined until it is measured. */
export function useWidthOf(element: HTMLElement | null) {
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    if (!element) {
      return;
    }
    const measure = () => {
      setWidth(element.offsetWidth);
    };
    measure();
    // Rendered in the frame it resizes in, so what is sized or dropped for
    // want of room is never drawn a frame late.
    const observer = new ResizeObserver(() => {
      flushSync(measure);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return width;
}

/**
 * Scrolls what a preview shows by most of a screen, as Space pages a
 * document: the pages of a viewer that moves them itself, else the first box
 * in it that scrolls. Reports whether anything could.
 */
export function scrollPreviewByScreen(body: Element | null, by: -1 | 1) {
  if (!body) {
    return false;
  }
  const pages = body.querySelector(`[${SCREEN_SCROLL_ATTRIBUTE}]`);
  if (pages) {
    pages.dispatchEvent(new CustomEvent(SCREEN_SCROLL_EVENT, { detail: by }));
    return true;
  }
  const scroller = [...body.querySelectorAll<HTMLElement>("*")].find(
    (element) =>
      element.scrollHeight > element.clientHeight + 1 &&
      /^(?:auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY),
  );
  if (!scroller) {
    return false;
  }
  scroller.scrollBy({
    behavior: "instant",
    top: by * scroller.clientHeight * SCREEN_SCROLL_SHARE,
  });
  return true;
}
