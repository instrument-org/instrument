import { ExternalLink } from "@/client/components/external-link";
import { LinkToken, useLink } from "@embedpdf/react/link";
import { useDocuments, usePage, useSelector } from "@embedpdf/react/runtime";
import { useStage as usePdfStage } from "@embedpdf/react/stage";
import { type MouseEvent, useEffect, useRef } from "react";

import { addressOf } from "./pdf-address";
import { goToPlace } from "./pdf-places";

/** How far the pointer can move between press and release and still click a link. */
const CLICK_SLOP_PX = 4;

const LINK_CLASSNAME =
  "pointer-events-auto absolute cursor-pointer rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The links of a page, each an unseen box over the words or picture it is on,
 * since the page itself is a bitmap. A link to an address answers every
 * gesture a link in the app does, which the library's own link layer does
 * not; one to a place in the document scrolls there.
 */
export function PdfLinkLayer() {
  const page = usePage();
  const documents = useDocuments();
  const stage = usePdfStage();
  const link = useLink();
  const links = useSelector(LinkToken, (each) => each.listLinks(page.ref));
  const pressedAt = useRef<null | { x: number; y: number }>(null);

  useEffect(() => {
    link.ensureLoaded(page.ref).catch(() => {
      // The page still reads without its links.
    });
  }, [link, page.ref]);

  return (
    <div
      className="pointer-events-none absolute inset-0"
      // A drag that starts on a link selects text, and ends in a click on the
      // link all the same.
      onClickCapture={(event) => {
        const pressed = pressedAt.current;
        if (
          pressed &&
          Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >
            CLICK_SLOP_PX
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
        pressedAt.current = null;
      }}
      onPointerDownCapture={(event) => {
        pressedAt.current = { x: event.clientX, y: event.clientY };
      }}
    >
      {links.map(({ bounds, id, target }) => {
        const from = page.transform.toPixels(bounds);
        const to = page.transform.toPixels({
          x: bounds.x + bounds.width,
          y: bounds.y + bounds.height,
        });
        const style = {
          height: to.y - from.y,
          left: from.x,
          top: from.y,
          width: to.x - from.x,
        };
        const address =
          target.kind === "uri" ? addressOf(target.uri) : undefined;
        if (address !== undefined) {
          return (
            <ExternalLink
              aria-label={address}
              className={LINK_CLASSNAME}
              href={address}
              key={id}
              onMouseDown={keepKeyboardOnPage}
              style={style}
            />
          );
        }
        if (target.kind !== "goto") {
          return null;
        }
        const { destination } = target;
        const pageIndex = documents.getPageIndex(destination.page);
        if (pageIndex < 0) {
          return null;
        }
        return (
          <button
            aria-label={`Go to page ${pageIndex + 1}`}
            className={LINK_CLASSNAME}
            key={id}
            onClick={() => {
              goToPlace(stage, destination);
            }}
            onMouseDown={keepKeyboardOnPage}
            style={style}
            type="button"
          />
        );
      })}
    </div>
  );
}

// A pressed link would take the keyboard, and the next Space would press it
// again rather than scroll.
function keepKeyboardOnPage(event: MouseEvent) {
  event.preventDefault();
}
