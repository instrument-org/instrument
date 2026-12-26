import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { type Selection, TextSelection } from "@milkdown/kit/prose/state";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { openSourcePopover } from "./html-render";
import { closeFloatsOf } from "./placement";

// See openMarkdownEditor: the session's file goes through the main process.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      write: { call: () => Promise.resolve({ ok: true, version: "2" }) },
    },
  }),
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

it("scrolls a caret out of view back into it at the editor's zoom", async () => {
  const view = await openZoomed("Line of text.\n\n".repeat(60));
  const frame = view.dom.closest<HTMLElement>(".md-editor");
  if (!frame) {
    throw new Error("no frame");
  }
  frame.style.height = "300px";
  frame.style.overflow = "auto";
  view.focus();
  const caretFrom = (selection: Selection, scrollTop: number) => {
    view.dispatch(view.state.tr.setSelection(selection));
    frame.scrollTop = scrollTop;
    view.dispatch(view.state.tr.scrollIntoView());
    const caret = view.coordsAtPos(view.state.selection.head);
    const box = frame.getBoundingClientRect();
    return { above: caret.top < box.top, below: caret.bottom > box.bottom };
  };
  const { doc } = view.state;
  expect(caretFrom(TextSelection.atEnd(doc), 0)).toEqual({
    above: false,
    below: false,
  });
  expect(caretFrom(TextSelection.atStart(doc), frame.scrollHeight)).toEqual({
    above: false,
    below: false,
  });
});

it("carries a table row under the pointer and drops it at the editor's zoom", async () => {
  const view = await openZoomed(
    "| A | B |\n|---|---|\n| a0 | b0 |\n| a1 | b1 |\n| a2 | b2 |\n| a3 | b3 |\n",
  );
  const cell = (text: string) => {
    const found = [...view.dom.querySelectorAll("td")].find(
      (td) => td.textContent?.trim() === text,
    );
    if (!found) {
      throw new Error(`no cell ${text}`);
    }
    return found.getBoundingClientRect();
  };
  await expect.poll(() => view.dom.querySelector("td")).not.toBeNull();
  const from = cell("b1");
  const handle = () =>
    view.dom.querySelector<HTMLElement>('.handle[data-role="row-drag-handle"]');
  await expect
    .poll(async () => {
      await userEvent.hover(
        [...view.dom.querySelectorAll("td")].find((td) =>
          td.textContent?.includes("b1"),
        ) ?? view.dom,
      );
      return handle()?.dataset.show;
    })
    .toBe("true");

  // The table hears a drag on the window. Sent to the body, it leaves out the
  // editor's own drop line, whose timer outlives the test.
  const data = new DataTransfer();
  const drag = (type: string, target: EventTarget, y: number) =>
    target.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: from.left + 4,
        clientY: y,
        dataTransfer: data,
      }),
    );
  const grip = handle();
  if (!grip) {
    throw new Error("no handle");
  }
  const middle = (box: DOMRect) => box.top + box.height / 2;
  const to = cell("b3");
  drag("dragstart", grip, middle(from));
  drag("dragover", document.body, middle(from) + 10);
  drag("dragover", document.body, middle(to));
  const preview = view.dom.querySelector(".drag-preview");
  await expect
    .poll(() => preview?.getBoundingClientRect().height ?? 0)
    .toBeCloseTo(from.height, -0.5);
  const box = preview?.getBoundingClientRect();
  expect(Math.abs(middle(box ?? new DOMRect()) - middle(to))).toBeLessThan(8);

  drag("drop", document.body, middle(to));
  expect(
    [...view.dom.querySelectorAll("td:first-child")].map((td) =>
      td.textContent?.trim(),
    ),
  ).toEqual(["a0", "a2", "a3", "a1"]);
  // The table focuses the editor a frame after the drop, which it has to still
  // be open for.
  await new Promise(requestAnimationFrame);
});
