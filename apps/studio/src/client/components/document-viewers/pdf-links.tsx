import { ExternalLink } from "@/client/components/external-link";
import {
  PdfAnnotationSubtype,
  type PdfDestinationObject,
  type PdfDocumentObject,
  type PdfEngine,
  type PdfLinkAnnoObject,
} from "@embedpdf/models";
import { type MouseEvent, useEffect, useRef, useState } from "react";

import { addressOf, destinationOf } from "./pdf-destination";

/** How far the pointer can move between press and release and still click a link. */
const CLICK_SLOP_PX = 4;

const LINK_CLASSNAME =
  "absolute cursor-pointer rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The links of a page, each an unseen box over the words or picture it is on,
 * since the page itself is a bitmap. A link to an address answers every
 * gesture a link in the app does; one to a place in the document scrolls
 * there.
 */
export function PdfLinkLayer({
  document,
  engine,
  onGoTo,
  pageIndex,
  scale,
}: {
  document: PdfDocumentObject;
  engine: PdfEngine;
  onGoTo: (destination: PdfDestinationObject) => void;
  pageIndex: number;
  scale: number;
}) {
  const links = usePageLinks(engine, document, pageIndex);
  const pressedAt = useRef<null | { x: number; y: number }>(null);

  return (
    <div
      className="contents"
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
      {links.map((link) => {
        const box = {
          height: link.rect.size.height * scale,
          left: link.rect.origin.x * scale,
          top: link.rect.origin.y * scale,
          width: link.rect.size.width * scale,
        };
        const address = addressOf(link.target);
        if (address !== undefined) {
          return (
            <ExternalLink
              aria-label={address}
              className={LINK_CLASSNAME}
              href={address}
              key={link.id}
              onMouseDown={keepKeyboardOnPage}
              style={box}
            />
          );
        }
        const destination = destinationOf(link.target);
        if (!destination) {
          return null;
        }
        return (
          <button
            aria-label={`Go to page ${destination.pageIndex + 1}`}
            className={LINK_CLASSNAME}
            key={link.id}
            onClick={() => {
              onGoTo(destination);
            }}
            onMouseDown={keepKeyboardOnPage}
            style={box}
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

function usePageLinks(
  engine: PdfEngine,
  document: PdfDocumentObject,
  pageIndex: number,
) {
  const [links, setLinks] = useState<PdfLinkAnnoObject[]>([]);
  useEffect(() => {
    const page = document.pages[pageIndex];
    if (!page) {
      return;
    }
    let isGone = false;
    engine.getPageAnnotations(document, page).wait(
      (annotations) => {
        if (!isGone) {
          setLinks(
            annotations.filter(
              (annotation) => annotation.type === PdfAnnotationSubtype.LINK,
            ),
          );
        }
      },
      () => {
        // The page still reads without its links.
      },
    );
    return () => {
      isGone = true;
    };
  }, [document, engine, pageIndex]);
  return links;
}
