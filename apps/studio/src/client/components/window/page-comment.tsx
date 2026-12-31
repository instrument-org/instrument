import {
  pagePointInWindow,
  windowPointInPage,
} from "@/client/lib/browser-pool";
import { keepListening } from "@/client/lib/keep-listening";
import { inPage } from "@/client/lib/page-zoom";
import { rpcClient } from "@/client/rpc/client";
import { type PagePress, type PageSpot } from "@/shared/page-spot";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useEffect, useEffectEvent, useState } from "react";

import { OverPage } from "./over-page";
import { useAskCard } from "./use-ask-card";

/**
 * The comment card for a local page, opened over the spot its right-click
 * menu's Comment… was picked on, with the spot outlined on the page. While
 * the card is up it covers the page, so the page can't scroll out from under
 * the outline and a press on it only closes the card.
 */
export function PageComment({
  path,
  targetId,
}: {
  path: string;
  targetId: BrowserTargetId;
}) {
  const { begin, card } = useAskCard(path);
  const [box, setBox] = useState<null | PageSpot["box"]>(null);

  const open = useEffectEvent(
    async ({ selectionText, ...press }: PagePress) => {
      const point = windowPointInPage(targetId, press);
      if (!point) {
        return;
      }
      const spot = await rpcClient.browser.pageSpot.call({
        ...point,
        selectionText,
        targetId,
      });
      if (!spot) {
        return;
      }
      const { height, width, x, y } = spot.box;
      const start = pagePointInWindow(targetId, { x, y });
      const end = pagePointInWindow(targetId, { x: x + width, y: y + height });
      const page = pagePointInWindow(targetId, { x: 0, y: 0 });
      if (!start || !end || !page) {
        return;
      }
      // What is scrolled out of sight above or beside the page's edge is not
      // where the card goes.
      const left = Math.max(start.x, page.x);
      const top = Math.max(start.y, page.y);
      const place = new DOMRect(
        left,
        top,
        Math.max(end.x - left, 0),
        Math.max(end.y - top, 0),
      );
      const letGo = () => {
        setBox(null);
      };
      setBox(spot.box);
      begin({
        context: spot.context,
        excerpt: spot.excerpt,
        onCancel: letGo,
        onStaged: letGo,
        reference: { getBoundingClientRect: () => place },
        target: spot.target,
      });
    },
  );

  useEffect(() => {
    const controller = new AbortController();
    void keepListening<{ press: PagePress; targetId: BrowserTargetId }>({
      onEach: async (event) => {
        if (event.targetId === targetId) {
          await open(event.press);
        }
      },
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.commentOnPage.call(undefined, { signal }),
    });
    return () => {
      controller.abort();
    };
  }, [targetId]);

  return (
    <>
      {box && (
        <OverPage target={targetId} waitsForPage>
          <div className="pointer-events-auto absolute inset-0 overflow-hidden">
            <div
              className="absolute rounded-sm ring-2 ring-brand-500"
              data-page-comment-spot
              style={{
                height: inPage(box.height),
                left: inPage(box.x),
                top: inPage(box.y),
                width: inPage(box.width),
              }}
            />
          </div>
        </OverPage>
      )}
      {card}
    </>
  );
}
