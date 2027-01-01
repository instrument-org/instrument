// A chat coming up from the new tab that started it: its box and its first
// message start where the tab's stood. Measured, since jsdom has no layout.
import { renderInBrowser } from "@/tests/render-browser";
import { useRef } from "react";
import { expect, it } from "vitest";

import {
  noteNewTabLeft,
  useArrivalFromNewTab,
} from "./use-arrival-from-new-tab";

const WORDS = "Order the boxes";

function Box({ words }: { words?: string }) {
  return (
    <div data-slot="composer-frame" style={{ height: 90, width: 300 }}>
      {words && (
        <div data-slot="composer-attachments">
          <span data-chip-name="boxes.png">boxes.png</span>
        </div>
      )}
      <div contentEditable suppressContentEditableWarning>
        <p>{words}</p>
      </div>
    </div>
  );
}

function Chat() {
  const columnRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useArrivalFromNewTab({
    columnRef,
    contentRef,
    words: WORDS,
  });
  return (
    <div style={{ height: 600, position: "relative" }}>
      <div ref={contentRef}>
        <div data-slot="sent-with-message" style={{ marginLeft: 250 }}>
          <span data-chip-name="boxes.png" style={{ display: "inline-block" }}>
            boxes.png
          </span>
        </div>
        <div data-sent-bubble style={{ marginLeft: 200, width: 150 }}>
          <div data-slot="user-message-content">{WORDS}</div>
        </div>
      </div>
      <div ref={columnRef} style={{ bottom: 0, position: "absolute" }}>
        <Box />
      </div>
    </div>
  );
}

const spot = (selector: string) => {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  return rect && { left: Math.round(rect.left), top: Math.round(rect.top) };
};

it("starts the box, the message and its file where the new tab had them", async () => {
  const tab = await renderInBrowser(
    <div data-tab style={{ marginLeft: 40, marginTop: 150 }}>
      <Box words={WORDS} />
    </div>,
  );
  const box = spot("[data-slot=composer-frame]");
  const words = spot("[contenteditable] p");
  const file = spot("[data-chip-name]");
  noteNewTabLeft(WORDS, document.querySelector("[data-tab]"));
  await tab.unmount();

  await renderInBrowser(<Chat />);
  const moving = document.getAnimations();
  expect(moving).toHaveLength(3);
  for (const each of moving) {
    each.pause();
    each.currentTime = 0;
  }
  expect(spot("[data-slot=composer-frame]")).toEqual(box);
  expect(spot("[data-slot=user-message-content]")).toEqual(words);
  expect(spot("[data-chip-name]")).toEqual(file);
});

it("leaves a chat opened any other way still", async () => {
  await renderInBrowser(<Chat />);
  expect(document.getAnimations()).toHaveLength(0);
});
