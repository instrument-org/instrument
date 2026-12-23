import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { afterEach, expect, it, vi } from "vitest";

import { openSourcePopover } from "./html-render";
import { closeFloatsOf } from "./placement";

// See openMarkdownEditor: the session's file goes through the main process.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const ZOOM = 1.5;

afterEach(closeMarkdownEditors);

/** The editor on `markdown`, zoomed as the app's root zooms it. */
async function openZoomed(markdown: string) {
  const view = await openMarkdownEditor(markdown);
  const frame = view.dom.closest<HTMLElement>(".md-editor");
  frame?.style.setProperty("zoom", String(ZOOM));
  return view;
}

/** A float once it is placed, and how much larger than its own lengths it is drawn. */
async function drawnFloat(selector: string, under: Element | DOMRect) {
  const anchor =
    under instanceof Element ? under.getBoundingClientRect() : under;
  const float = () => document.querySelector<HTMLElement>(selector);
  await expect
    .poll(() => float()?.getBoundingClientRect().top ?? 0)
    .toBeGreaterThanOrEqual(anchor.bottom);
  const element = float();
  if (!element) {
    throw new Error(`no ${selector}`);
  }
  const box = element.getBoundingClientRect();
  return {
    gap: Math.round(box.top - anchor.bottom),
    left: Math.round(box.left - anchor.left),
    scale: box.width / element.offsetWidth,
  };
}

it("draws a code block's language list at the editor's zoom, under its button", async () => {
  const view = await openZoomed("```js\nconst a = 1;\n```\n");
  await expect
    .poll(() => view.dom.querySelector(".language-button"))
    .not.toBeNull();
  const button = view.dom.querySelector<HTMLElement>(".language-button");
  if (!button) {
    throw new Error("no language button");
  }
  button.click();
  const { gap, left, scale } = await drawnFloat(".md-lang-picker", button);
  expect(scale).toBeCloseTo(ZOOM, 1);
  expect({ gap, left }).toEqual({ gap: 4, left: 0 });
});

it("draws the block menu at the editor's zoom, under its grip", async () => {
  const view = await openZoomed("A paragraph.\n\nAnother one.\n");
  await expect
    .poll(() => document.querySelector(".milkdown-block-handle"))
    .not.toBeNull();
  const text = view.dom.querySelector("p")?.getBoundingClientRect();
  view.dom.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: (text?.left ?? 0) + 40,
      clientY: (text?.top ?? 0) + 10,
    }),
  );
  const handle = document.querySelector<HTMLElement>(".milkdown-block-handle");
  await expect.poll(() => handle?.dataset.show).toBe("true");
  const grip = handle?.querySelector(".operation-item:last-child");
  if (!grip) {
    throw new Error("no grip");
  }
  const at = grip.getBoundingClientRect();
  const press = {
    bubbles: true,
    button: 0,
    clientX: at.x + 4,
    clientY: at.y + 4,
  };
  grip.dispatchEvent(new PointerEvent("pointerdown", press));
  grip.dispatchEvent(new MouseEvent("mousedown", press));
  grip.dispatchEvent(new PointerEvent("pointerup", press));
  const { gap, left, scale } = await drawnFloat(".md-menu", at);
  expect(scale).toBeCloseTo(ZOOM, 1);
  expect({ gap, left }).toEqual({ gap: 4, left: 0 });
});

it("draws the HTML source popover at its anchor's zoom, inside the window", async () => {
  const anchor = document.createElement("div");
  anchor.style.cssText = `zoom:${String(ZOOM)};width:100px;height:20px`;
  document.body.append(anchor);
  openSourcePopover(anchor, "<b>one</b>\n".repeat(200), vi.fn());
  const { gap, scale } = await drawnFloat(".md-html-popover", anchor);
  expect(scale).toBeCloseTo(ZOOM, 1);
  expect(gap).toBe(6);
  const box = document
    .querySelector(".md-html-popover")
    ?.getBoundingClientRect();
  expect(box?.width).toBe(560 * ZOOM);
  expect(box?.bottom).toBeLessThanOrEqual(window.innerHeight - 8);
});

it("closes an editor's floats as it leaves the screen, saving the source being edited", async () => {
  const view = await openZoomed("```js\nconst a = 1;\n```\n\nPears.\n");
  await expect
    .poll(() => view.dom.querySelector(".language-button"))
    .not.toBeNull();
  view.dom.querySelector<HTMLElement>(".language-button")?.click();
  await expect
    .poll(() => document.querySelector(".md-lang-picker"))
    .not.toBeNull();
  const save = vi.fn();
  const anchor = view.dom.querySelector("p");
  if (!anchor) {
    throw new Error("no paragraph");
  }
  openSourcePopover(anchor, "<b>one</b>", save);
  const area = document.querySelector<HTMLTextAreaElement>(
    ".md-html-popover textarea",
  );
  if (!area) {
    throw new Error("no source field");
  }
  area.value = "<b>two</b>";

  // Another editor leaving the screen takes nothing of this one's.
  closeFloatsOf(document.createElement("div"));
  expect(document.querySelectorAll(".md-float")).toHaveLength(2);

  closeFloatsOf(view.dom);
  expect(document.querySelectorAll(".md-float")).toHaveLength(0);
  expect(save).toHaveBeenCalledExactlyOnceWith("<b>two</b>");
});
