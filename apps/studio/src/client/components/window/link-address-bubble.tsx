import { useAppZoomStyle } from "@/client/hooks/use-app-zoom";
import { useGuest, useGuestShown } from "@/client/hooks/use-browser-targets";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { getGuestElement, pagePointInWindow } from "@/client/lib/browser-pool";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { getDomain } from "tldts";
import { withoutWww } from "@instrument-org/shared";

/** How long the pointer rests on a link before its address shows, so a pointer passing over links shows nothing. */
const APPEAR_DELAY_MS = 80;

/**
 * The address of the link under the pointer, at the page's bottom-left
 * corner as a browser's status bubble is, moving to the bottom-right while
 * the pointer is near it. Mounted inside the page's slot and drawn over the
 * guest; the page reports the link (`update-target-url`), so nothing runs in
 * it.
 */
export function LinkAddressBubble({
  pageUrl,
  targetId,
}: {
  pageUrl: null | string;
  targetId: BrowserTargetId;
}) {
  const href = useHoveredLink(targetId);
  const pointer = useLinkPointer(targetId, href);
  const zoomStyle = useAppZoomStyle();
  const { zoom } = zoomStyle;
  const portalContainer = usePortalContainer();
  const placeRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<null | CSSProperties>(null);
  const [right, setRight] = useState(false);

  // The guest stands on the body above every layer of the window's own but
  // the floating ones, so the bubble floats too: in a frame over the page's
  // place, cut to the corners the guest is cut to, one layer above it.
  useLayoutEffect(() => {
    const place = placeRef.current;
    if (href === null || !place) {
      return;
    }
    const guest = getGuestElement(targetId);
    const { height, left, top, width } = place.getBoundingClientRect();
    setFrame({
      borderRadius: guest?.style.borderRadius ?? "",
      height,
      left,
      top,
      width,
      zIndex: Number(guest?.style.zIndex || 0) + 1,
    });
  }, [href, targetId, zoom]);

  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    const place = placeRef.current;
    const at = pointer && pagePointInWindow(targetId, pointer);
    if (!bubble || !place || !at) {
      setRight(false);
      return;
    }
    const { x, y } = at;
    const area = place.getBoundingClientRect();
    const own = bubble.getBoundingClientRect();
    // Near is within a bubble's height of where it stands at the left.
    setRight(
      x <= area.left + own.width + own.height &&
        y >= area.bottom - own.height * 2,
    );
  }, [frame, pointer, targetId]);

  const place = (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0"
      ref={placeRef}
    />
  );
  if (href === null || frame === null) {
    return place;
  }
  const { host, offSite, path } = shownAddressOf(href, pageUrl);
  const tail = tailOf(path);
  const hostClass = offSite ? "text-foreground" : "text-muted-foreground";
  const pathClass = offSite ? "text-muted-foreground" : "text-foreground";
  return (
    <>
      {place}
      {createPortal(
        <div
          aria-hidden
          className="pointer-events-none fixed overflow-hidden"
          style={frame}
        >
          <div
            className={cn(
              "absolute bottom-0 flex max-w-[min(100%,max(60%,20rem))] border-t bg-background px-2 py-0.5 text-xs leading-5 whitespace-pre",
              right
                ? "right-0 rounded-tl-md border-l"
                : "left-0 rounded-tr-md border-r",
            )}
            data-link-address
            ref={bubbleRef}
            style={zoomStyle}
          >
            <span className="min-w-0 truncate">
              <span className={hostClass}>{host}</span>
              <span className={pathClass}>
                {path.slice(0, path.length - tail.length)}
              </span>
            </span>
            {tail && <span className={cn("shrink-0", pathClass)}>{tail}</span>}
          </div>
        </div>,
        portalContainer ?? document.body,
      )}
    </>
  );
}

/**
 * The address of the link under the pointer in a target's page; null while
 * there is none, or while no slot shows the page. A page that leaves the
 * screen under the pointer (its link opened another tab) never says the
 * pointer left the link, and the bubble, on the body, would stand over
 * whatever took the page's place.
 */
function useHoveredLink(targetId: BrowserTargetId): null | string {
  const guest = useGuest(targetId);
  const isShown = useGuestShown(targetId);
  const [hovered, setHovered] = useState<null | {
    href: string;
    targetId: BrowserTargetId;
  }>(null);

  useEffect(() => {
    if (!guest || !isShown) {
      return;
    }
    let showing = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (href: string) => {
      showing = true;
      setHovered({ href, targetId: guest.targetId });
    };
    const hide = () => {
      clearTimeout(timer);
      showing = false;
      setHovered(null);
    };
    const stops = [
      guest.on("update-target-url", ({ url }) => {
        if (url === "") {
          hide();
        } else if (showing) {
          show(url);
        } else {
          clearTimeout(timer);
          timer = setTimeout(show, APPEAR_DELAY_MS, url);
        }
      }),
      // The link pressed took the page elsewhere; the next page says when
      // the pointer is on one of its own.
      guest.on("did-navigate", hide),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
      hide();
    };
  }, [guest, isShown]);

  return hovered?.targetId === targetId ? hovered.href : null;
}

/** Where the pointer is in a target's page while its address bubble shows, in the page's pixels. */
function useLinkPointer(
  targetId: BrowserTargetId,
  href: null | string,
): null | { x: number; y: number } {
  const [pointer, setPointer] = useState<null | {
    targetId: BrowserTargetId;
    x: number;
    y: number;
  }>(null);

  // Heard for as long as the page is up rather than while the bubble shows,
  // since main says where the pointer is as it reaches the link.
  useEffect(() => {
    const controller = new AbortController();
    void followLinkPointer(targetId, controller.signal, setPointer);
    return () => {
      controller.abort();
    };
  }, [targetId]);

  return href !== null && pointer?.targetId === targetId ? pointer : null;
}

/** Hands on each place main says the pointer is in a target's page, until `signal` ends it. */
async function followLinkPointer(
  targetId: BrowserTargetId,
  signal: AbortSignal,
  onPointer: (pointer: {
    targetId: BrowserTargetId;
    x: number;
    y: number;
  }) => void,
) {
  try {
    const subscription = await rpcClient.browser.events.linkPointer.call(
      undefined,
      { signal },
    );
    for await (const event of subscription) {
      if (event.targetId === targetId) {
        onPointer(event);
      }
    }
  } catch {
    // Ended with the panel, or the window's connection; the bubble stays at
    // the left until the next page subscribes.
  }
}

/**
 * A link's address as the bubble shows it: a web address without its
 * scheme, split into its host and the rest, and whether it leads to another
 * site than the page's own. Any other address (`mailto:`, `file:`) is shown
 * whole, as `path`.
 */
interface ShownAddress {
  host: string;
  offSite: boolean;
  path: string;
}

export function shownAddressOf(
  href: string,
  pageUrl: null | string,
): ShownAddress {
  const url = URL.parse(href);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return { host: "", offSite: false, path: readable(href) };
  }
  const rest = `${url.pathname}${url.search}${url.hash}`;
  return {
    host: withoutWww(url.host),
    offSite: siteOf(url) !== siteOf(URL.parse(pageUrl ?? "")),
    path: rest === "/" ? "" : readable(rest),
  };
}

/** A web address's site, by its registrable domain; null for any other. */
function siteOf(url: null | URL): null | string {
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return null;
  }
  return getDomain(url.hostname) ?? url.hostname;
}

/** Escaped letters shown as themselves, as a browser's address bar does. */
function readable(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

/**
 * Where a long address is cut: everything before `tail` gives way to an
 * ellipsis when the bubble runs out of room, so the address's end stays in
 * view. Empty for an address short enough to always fit.
 */
function tailOf(path: string): string {
  return path.length > TAIL_LENGTH * 2 ? path.slice(-TAIL_LENGTH) : "";
}

const TAIL_LENGTH = 18;
