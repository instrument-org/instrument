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
    <div data-slot="composer-frame" style={{ height: 60, width: 300 }}>
      <div contentEditable suppressContentEditableWarning>
        <p>{words}</p>
      </div>
    </div>
  );
}

function Chat() {
  const columnRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const arriving = useArrivalFromNewTab({
    columnRef,
    contentRef,
    sentPrompt: WORDS,
  });
  return (
    <div style={{ height: 600, position: "relative" }}>
      <div ref={contentRef}>
        <div data-sent-bubble style={{ marginLeft: 200, width: 150 }}>
          <div data-slot="user-message-content">{WORDS}</div>
        </div>
      </div>
      <div ref={columnRef} style={{ bottom: 0, position: "absolute" }}>
        <Box />
      </div>
      <output>{arriving}</output>
    </div>
  );
}

const spot = (selector: string) => {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  return rect && { left: Math.round(rect.left), top: Math.round(rect.top) };
};

it("starts the box and the message where the new tab had them, and says so until they land", async () => {
  const tab = await renderInBrowser(
    <div data-tab style={{ marginLeft: 40, marginTop: 150 }}>
      <Box words={WORDS} />
    </div>,
  );
  const box = spot("[data-slot=composer-frame]");
  const words = spot("[contenteditable] p");
  noteNewTabLeft(WORDS, document.querySelector("[data-tab]"));
  await tab.unmount();

  const chat = await renderInBrowser(<Chat />);
  const moving = document.getAnimations();
  expect(moving).toHaveLength(2);
  for (const each of moving) {
    each.pause();
    each.currentTime = 0;
  }
  expect(spot("[data-slot=composer-frame]")).toEqual(box);
  expect(spot("[data-slot=user-message-content]")).toEqual(words);
  await expect.element(chat.getByRole("status")).toHaveTextContent(WORDS);
  for (const each of moving) {
    each.finish();
  }
  await expect.element(chat.getByRole("status")).toHaveTextContent("");
});

it("leaves a chat opened any other way still", async () => {
  await renderInBrowser(<Chat />);
  expect(document.getAnimations()).toHaveLength(0);
});
