// The arrow keys' ring around a message and the scroll that shows it, under
// the window's zoom. Measured, since jsdom has no layout.
import { renderInBrowser } from "@/tests/render-browser";
import { useRef } from "react";
import { expect, it } from "vitest";

import "../../styles/globals.css";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { MessageKeys, type MessageKeysHandle } from "./message-keys";

const noop = () => undefined;

/** Stops taller than half the view, so a step up leaves the one above out of view. */
const STOP_PX = 240;
const STOPS = 5;
const VIEW = 400;

let keys: MessageKeysHandle | null = null;

function Keyed({ zoom }: { zoom: number }) {
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <div style={{ zoom }}>
      <MessageScrollerProvider>
        <MessageKeys
          contentRef={contentRef}
          onLeave={noop}
          ref={(handle) => {
            keys = handle;
          }}
        />
        <MessageScroller style={{ height: VIEW, width: 480 }}>
          <MessageScrollerViewport>
            <MessageScrollerContent
              className="relative p-4"
              ref={contentRef}
              style={{ gap: 16 }}
            >
              {Array.from({ length: STOPS }, (_, at) => (
                <div
                  data-message-stop="reply"
                  key={at}
                  style={{ height: STOP_PX }}
                />
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </div>
  );
}

const stops = () => [
  ...document.querySelectorAll<HTMLElement>("[data-message-stop]"),
];

function ring() {
  const element = document.querySelector<HTMLElement>("[data-message-ring]");
  if (!element) {
    throw new Error("no ring");
  }
  return element;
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

/** Where the ring is and how big, in the transcript's layout px. */
const boxOf = (element: HTMLElement) => ({
  height: element.offsetHeight,
  left: element.offsetLeft,
  top: element.offsetTop,
  width: element.offsetWidth,
});

it.each([1, 1.5])(
  "rings a message, and scrolls the one above to just under the top, at %fx zoom",
  async (zoom) => {
    await renderInBrowser(<Keyed zoom={zoom} />);
    expect(keys?.enterFromBox()).toBe(true);
    const last = stops().at(-1);
    if (!last) {
      throw new Error("no stops");
    }
    // Eight px off the message on every side.
    await expect
      .poll(() => boxOf(ring()))
      .toEqual({
        height: last.offsetHeight + 16,
        left: last.offsetLeft - 8,
        top: last.offsetTop - 8,
        width: last.offsetWidth + 16,
      });

    last.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowUp" }),
    );
    const above = stops().at(-2);
    if (!above) {
      throw new Error("no stop above");
    }
    // Its top 24 px under the pane's, in layout px.
    await expect
      .poll(
        () =>
          (above.getBoundingClientRect().top -
            viewport().getBoundingClientRect().top) /
          zoom,
      )
      .toBeCloseTo(24, 0);
    expect(boxOf(ring()).top).toBe(above.offsetTop - 8);
  },
);
