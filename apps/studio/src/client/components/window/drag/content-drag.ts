import { type FileDragProps, useFileDrag } from "@/client/hooks/use-file-drag";
import { hostPathOfFileUrl } from "@/client/lib/file-url";
import { isSlip, type Point, SLIP_PX } from "./landing";
import {
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

/**
 * Content a press can carry out of where it is: a file or folder on the
 * computer, by its path, or a link, by its address. Unlike a piece of the
 * window (a tab, a group's row, a bookmark), content is held by the
 * system's drag, so it can leave the app, and every place here that takes
 * it takes it the way it takes the same thing dragged in from the Finder or
 * another browser (`useSystemDrags`).
 */
export type Content =
  | { hostPath: string; kind: "file" }
  | { kind: "link"; title: string; url: string };

/** What an address carries: the file or folder a `file://` address names, else the link. */
export function contentOfAddress(url: string, title: string): Content {
  const hostPath = hostPathOfFileUrl(url);
  if (hostPath) {
    // A folder's address ends in a separator, which its path does not.
    const trimmed = hostPath.replace(/(?<=.)[/\\]+$/, "");
    return { hostPath: trimmed, kind: "file" };
  }
  return { kind: "link", title, url };
}

/**
 * The link this window's own drag carries while it is in the air, which the
 * system's drag says only at the release, with where and when it started
 * and where over the window it was last (`isOwnLinkSlip`).
 */
let linkInAir:
  | {
      at: number;
      from: Point;
      last: Point | undefined;
      source: HTMLElement | null;
      title: string;
      url: string;
    }
  | undefined;

/**
 * Whether this window's own link is over `point` close enough to where its
 * drag started that letting go there would be a click that slipped rather
 * than a drop: nothing takes it there.
 */
export function isOwnLinkSlip(point: Point) {
  return (
    linkInAir !== undefined &&
    Math.hypot(point.x - linkInAir.from.x, point.y - linkInAir.from.y) < SLIP_PX
  );
}

/** Follows this window's own link over the window, for `isOwnLinkSlip` at its end. */
function followLink(event: globalThis.DragEvent) {
  if (linkInAir) {
    linkInAir.last =
      event.type === "dragleave" && event.relatedTarget === null
        ? undefined
        : { x: event.clientX, y: event.clientY };
  }
}

/**
 * Ends this window's own link drag, which was the click it slipped from when
 * it was let go quickly where it started: the click the drag took is given
 * back to what was pressed.
 */
function endLinkDrag() {
  const link = linkInAir;
  linkInAir = undefined;
  window.removeEventListener("dragover", followLink, { capture: true });
  window.removeEventListener("dragleave", followLink, { capture: true });
  if (link?.last && isSlip(link.from, link.last, Date.now() - link.at)) {
    link.source?.click();
  }
}

/** The link this window put in the system's drag, while it is in the air. */
export function ownLinkInAir(): { title: string; url: string } | undefined {
  return linkInAir && { title: linkInAir.title, url: linkInAir.url };
}

/**
 * The tab whose address field the drag in the air was pressed on, with
 * what the field carried: a drop in this window moves that tab, where the
 * same content from anywhere else opens as a new one.
 */
let tabInAir: { content: Content; tab: string } | undefined;

/**
 * The tab an address field's drag still in the air was pressed on. The
 * page hears no pointer events while the system's drag is in the air, so
 * the press let go or a new one ends it: a file's drag hands the page
 * nothing else at its end. A link's is over once this window's own drag no
 * longer carries it.
 */
export function ownTabInAir(): string | undefined {
  if (!tabInAir) {
    return undefined;
  }
  const { content, tab } = tabInAir;
  return content.kind === "file" || linkInAir?.url === content.url
    ? tab
    : undefined;
}

/** Lets go of the tab an address field's drag was pressed on (`ownTabInAir`). */
export function endTabInAir() {
  tabInAir = undefined;
}

function holdTabInAir(tab: string, content: Content) {
  tabInAir = { content, tab };
  for (const type of ["pointerdown", "pointerup"] as const) {
    window.addEventListener(type, endTabInAir, { capture: true, once: true });
  }
}

/** The pieces of a link a drop target reads: its address listed, as text, and as markup carrying its name. */
function linkTransfer({ title, url }: { title: string; url: string }) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.textContent = title || url;
  return {
    "text/html": anchor.outerHTML,
    "text/plain": url,
    "text/uri-list": url,
  };
}

/**
 * How long a press on a link that waits for a hold (`afterHold`) stays put
 * before it can drag: Blink's own delay on a Mac before a press on selected
 * words drags them rather than selecting (`kTextDragDelay`).
 */
const LINK_HOLD_MS = 150;

/**
 * Props that make an element a handle for its content, held by the system's
 * drag: a file goes as the file, as a row of Files drags (`useFileDrag`),
 * and a link as a link, as one in a browser's page drags. Nothing makes an
 * element drag where it carries nothing, or while it is being edited
 * (`isOff`), where a press selects words.
 *
 * A link's drag is Blink's, which starts 3px from the press and can't wait
 * any longer, well inside the drift of a click. Where a click does something
 * of its own (edits a field, renames), `afterHold` makes the link drag only
 * from a press held still for a moment first, as words a Mac selects do; a
 * press that moves sooner stays a click. A file's drag waits for a longer
 * stretch on its own (`useFileDrag`), so it takes no hold.
 */
export function useContentDrag(
  content: Content | undefined,
  {
    afterHold = false,
    isOff = false,
    tab,
  }: {
    afterHold?: boolean;
    isOff?: boolean;
    /** The tab whose address the content is, which a drop in this window moves rather than opening the content again (`ownTabInAir`). */
    tab?: string | undefined;
  } = {},
): Partial<FileDragProps> & { onDragEnd?: () => void } {
  const file =
    !isOff && content?.kind === "file"
      ? { hostPath: content.hostPath }
      : undefined;
  const fileDrag = useFileDrag(file);
  const hold = useLinkHold();
  if (isOff || !content) {
    return {};
  }
  if (content.kind === "file") {
    return tab === undefined
      ? fileDrag
      : {
          ...fileDrag,
          onDragStart: (event: DragEvent) => {
            fileDrag.onDragStart(event);
            holdTabInAir(tab, content);
          },
        };
  }
  return {
    draggable: afterHold ? hold.isHeld : true,
    ...(afterHold ? { onPointerDown: hold.onPointerDown } : {}),
    onDragEnd: () => {
      endLinkDrag();
      endTabInAir();
    },
    onDragStart: (event: DragEvent) => {
      startLinkDrag(event, content);
      if (tab !== undefined) {
        holdTabInAir(tab, content);
      }
    },
  };
}

/**
 * Where the pointer holds the picture of a link, from its top left corner:
 * outside it, so the picture rides below and right of the pointer and the
 * tabs, rows and line under the pointer stay in sight.
 */
const LINK_PICTURE_AT = { x: -10, y: -18 };

/** Puts a link in the system's drag, under a picture of its name. */
function startLinkDrag(event: DragEvent, link: { title: string; url: string }) {
  const transfer = event.dataTransfer;
  // A link inside something else that drags (a chip inside a row) is the
  // one held.
  event.stopPropagation();
  transfer.clearData();
  for (const [type, data] of Object.entries(linkTransfer(link))) {
    transfer.setData(type, data);
  }
  transfer.effectAllowed = "copyLink";
  const from = { x: event.clientX, y: event.clientY };
  linkInAir = {
    at: Date.now(),
    from,
    last: from,
    source:
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null,
    title: link.title,
    url: link.url,
  };
  window.addEventListener("dragover", followLink, { capture: true });
  window.addEventListener("dragleave", followLink, { capture: true });
  const picture = linkPicture(link);
  transfer.setDragImage(picture, LINK_PICTURE_AT.x, LINK_PICTURE_AT.y);
  // The picture is taken as the drag starts, so it can go straight after.
  setTimeout(() => {
    picture.remove();
  }, 0);
}

/** A chip of a link's name, off screen, for the system to picture the drag by. */
function linkPicture({ title, url }: { title: string; url: string }) {
  const chip = document.createElement("div");
  chip.textContent = title || url;
  Object.assign(chip.style, {
    background: "var(--popover)",
    borderRadius: "10px",
    color: "var(--foreground)",
    font: "500 13px/32px var(--font-sans)",
    left: "-1000px",
    maxWidth: "256px",
    overflow: "hidden",
    padding: "0 12px",
    position: "fixed",
    textOverflow: "ellipsis",
    top: "-1000px",
    whiteSpace: "nowrap",
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.append(chip);
  return chip;
}

/**
 * Whether the press under way has been held long enough to drag. Blink asks
 * whether the pressed element drags at every move until the drag starts, and
 * a press that moved while it did not never drags, so the element turns
 * draggable only once the press has sat still for `LINK_HOLD_MS`.
 */
function useLinkHold() {
  const [isHeld, setHeld] = useState(false);
  const endRef = useRef<() => void>(undefined);
  useEffect(() => () => endRef.current?.(), []);
  return {
    isHeld,
    onPointerDown: (event: ReactPointerEvent) => {
      endRef.current?.();
      if (event.button !== 0) {
        return;
      }
      const timer = setTimeout(() => {
        setHeld(true);
      }, LINK_HOLD_MS);
      const end = () => {
        clearTimeout(timer);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        endRef.current = undefined;
        setHeld(false);
      };
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      endRef.current = end;
    },
  };
}
