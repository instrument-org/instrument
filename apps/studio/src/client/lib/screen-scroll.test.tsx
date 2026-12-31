import { expect, it, vi } from "vitest";

import { scrollFrameByKey } from "./screen-scroll";

it("gives a key pressed on a file's frame to the pages its viewer moves itself", () => {
  const frame = document.createElement("div");
  const pages = document.createElement("div");
  const toolbar = document.createElement("button");
  pages.dataset.screenScroll = "";
  frame.append(toolbar, pages);
  const onKey = vi.fn((event: KeyboardEvent) => event.key);
  pages.addEventListener("keydown", onKey);
  frame.addEventListener("keydown", (event) => {
    scrollFrameByKey(event, frame);
  });
  const press = (target: Element, key: string) => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  expect(press(frame, "PageDown")).toBe(true);
  expect(onKey).toHaveReturnedWith("PageDown");
  // One that scrolls nothing, and one pressed on something in the frame.
  expect(press(frame, "Backspace")).toBe(false);
  expect(press(toolbar, " ")).toBe(false);
  expect(onKey).toHaveBeenCalledOnce();
});
