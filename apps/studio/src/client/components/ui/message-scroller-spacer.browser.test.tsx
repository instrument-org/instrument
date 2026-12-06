// The scroller's viewport as the browser styles it, since jsdom computes no
// scrollbar.
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "./message-scroller";

/** A short chat. */
function Harness() {
  return (
    <MessageScrollerProvider autoScroll={false}>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: 300 }}>
          <MessageScrollerContent className="gap-4 p-4 pb-8">
            {Array.from({ length: 4 }, (_, index) => (
              <MessageScrollerItem
                key={index}
                messageId={`row-${index}`}
                style={{ height: 120.4 }}
              />
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function viewport() {
  const element = document.querySelector<HTMLElement>(
    "[data-slot=message-scroller-viewport]",
  );
  if (!element) {
    throw new Error("no viewport");
  }
  return element;
}

it("keeps the scrollbar's room while nothing scrolls", async () => {
  await renderInBrowser(<Harness />);
  expect(getComputedStyle(viewport()).scrollbarGutter).toBe("stable");
});
