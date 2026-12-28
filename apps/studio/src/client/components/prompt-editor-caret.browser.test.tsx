import { renderInBrowser } from "@/tests/render-browser";
import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { PromptEditor, type PromptEditorRef } from "./prompt-editor";

// Where the caret goes beside a chip, a link and a quote, and at the edges of
// a box that scrolls: places the browser alone puts it wrong.

const APP = "[Gmail](instrument://app/gmail)";
const LINK = "https://example.com/pricing";

const isMac = /Mac/u.test(navigator.platform);

const noop = () => {
  // These tests read the box, not what it sends.
};

async function renderBox(
  value: string,
  { height, width = 420 }: { height?: number; width?: number } = {},
) {
  const ref = createRef<PromptEditorRef>();
  await renderInBrowser(
    <div className="flex flex-col" style={{ height, width }}>
      <PromptEditor
        apps={[{ name: "Gmail", slug: "gmail" }]}
        autoFocus
        bounds={null}
        defaultValue={value}
        disabled={false}
        onChange={vi.fn()}
        onPaste={() => false}
        onSubmit={noop}
        ref={ref}
        skills={[]}
      />
    </div>,
  );
  const box = document.querySelector<HTMLElement>(".prompt-editor");
  if (!box) {
    throw new Error("The box did not render");
  }
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(box);
  });
  return { box, words: () => ref.current?.getValue() };
}

/** Presses a key a number of times, each once the editor has read the last. */
async function press(key: string, times = 1) {
  for (let each = 0; each < times; each++) {
    await userEvent.keyboard(key);
    await new Promise(requestAnimationFrame);
  }
}

const chipIn = (box: HTMLElement) => {
  const chip = box.querySelector<HTMLElement>("p > [contenteditable=false]");
  if (!chip) {
    throw new Error("The box has no chip");
  }
  return chip;
};

describe("a press on a chip that does nothing itself", () => {
  it.each([
    { typed: `ask z${APP} now`, x: 4 },
    { typed: `ask ${APP}z now`, x: 50 },
  ])("puts the caret at its nearer side, $x px in", async ({ typed, x }) => {
    const { box, words } = await renderBox(`ask ${APP} now`);
    await userEvent.click(chipIn(box), { position: { x, y: 10 } });
    await press("z");
    expect(words()).toBe(typed);
  });

  it("takes it whole on a double click, for a letter to replace", async () => {
    const { box, words } = await renderBox(`ask ${APP} now`);
    await userEvent.dblClick(chipIn(box), { position: { x: 50, y: 10 } });
    await press("z");
    expect(words()).toBe("ask z now");
  });
});

it("gives a chip a box as tall as the words beside it, which the caret there takes", async () => {
  const { box } = await renderBox(`${APP} now`);
  const words = document.createRange();
  words.selectNodeContents(chipIn(box).nextSibling ?? box);
  expect(chipIn(box).getBoundingClientRect().height).toBeCloseTo(
    words.getBoundingClientRect().height,
    0,
  );
  expect(box.querySelector("p")?.getBoundingClientRect().height).toBe(24);
});

describe("a caret in front of an icon", () => {
  it.each([
    { icon: ".prompt-link-icon", value: `see ${LINK} now` },
    { icon: ".ProseMirror-widget", value: "see ~/notes/todo.md now" },
  ])("is before it in $value", async ({ icon, value }) => {
    const { box } = await renderBox(value);
    await press("{ArrowLeft}", value.length - "see ".length);
    const selection = document.getSelection();
    const caret = document.createRange();
    caret.setStart(box, 0);
    if (!selection?.focusNode) {
      throw new Error("The box has no caret");
    }
    caret.setEnd(selection.focusNode, selection.focusOffset);
    const drawn = box.querySelector(icon);
    expect(drawn).not.toBeNull();
    expect(caret.toString()).toBe("see ");
    expect(caret.cloneContents().querySelector(icon)).toBeNull();
  });
});

describe("lines a chip is on", () => {
  // Wraps to "one two three" and "<Gmail> go on".
  const WRAPPED = `one two three ${APP} go on`;

  it.runIf(isMac)("goes to the start of a line a chip opens", async () => {
    const { words } = await renderBox(WRAPPED, { width: 125 });
    await press("{Meta>}{ArrowLeft}{/Meta}");
    await press("z");
    expect(words()).toBe(`one two three z${APP} go on`);
  });

  it("goes down to the near side of a chip under the caret", async () => {
    const { words } = await renderBox(WRAPPED, { width: 125 });
    await press("{ArrowLeft}", WRAPPED.length - APP.length + 1);
    await press("{ArrowDown}");
    await press("z");
    expect(words()).toBe(`one two three z${APP} go on`);
  });

  it("stops on a line that is only a chip", async () => {
    const paste = pastedTextToken("some words\n".repeat(40));
    const { words } = await renderBox(`one ${paste} b`, { width: 170 });
    await press("{ArrowUp}");
    await press("z");
    expect(words()).toBe(`one z${paste} b`);
  });

  it.runIf(isMac)("deletes to the start of the line after a chip", async () => {
    const { words } = await renderBox(`some words ${APP}`);
    await press("{Meta>}{Backspace}{/Meta}");
    expect(words()).toBe("");
  });
});

it("keeps its column over a quote, both ways", async () => {
  const { words } = await renderBox("abcd\n\n> quoted\n\nabcd");
  await press("{ArrowLeft}", 2);
  await press("{ArrowUp}");
  await press("y");
  await press("{ArrowLeft}");
  await press("{ArrowDown}");
  await press("z");
  expect(words()).toBe("abycd\n\n> quoted\n\nabzcd");
});

it("keeps the caret's line clear of the fade as it moves up and down", async () => {
  const { box } = await renderBox(
    Array.from({ length: 14 }, (_, line) => `line ${line}`).join("\n"),
    { height: 120 },
  );
  const scroller = box.parentElement;
  if (!scroller) {
    throw new Error("The box has no scroller");
  }
  const clearance = () => {
    const caret = document.getSelection()?.getRangeAt(0).getClientRects()[0];
    const edges = scroller.getBoundingClientRect();
    return caret
      ? Math.min(caret.top - edges.top, edges.bottom - caret.bottom)
      : 0;
  };
  // Each stops short of the first and last line, which have no fade.
  for (const [key, times] of [
    ["{ArrowUp}", 9],
    ["{ArrowDown}", 6],
  ] as const) {
    await press(key, times);
    expect(clearance()).toBeGreaterThanOrEqual(23);
  }
});
