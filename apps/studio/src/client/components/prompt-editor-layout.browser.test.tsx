import { renderInBrowser } from "@/tests/render-browser";
import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PromptEditor } from "./prompt-editor";
import { withAddresses } from "./prompt-editor-addresses";
import { promptDocFromText, promptSchema } from "./prompt-editor-model";
import { SkillMentionText } from "./skill-mention-text";

// Every kind of thing the reply box draws inside a line, in one message, at
// the box's own text size: what a new kind, or a change to one, has to keep.
// Each check is a relation between things on screen (one baseline a line, a
// line's height, a redraw that shows what was there), so a font or a size
// that changes them all together changes no result.

// Every site's icon, an image the page can load, so an icon shows as it does
// in the app.
const siteIcon = vi.hoisted(() => ({ url: "" }));
vi.mock("@/client/lib/favicon-url", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/favicon-url")>()),
  getFaviconUrl: () => siteIcon.url,
}));

beforeAll(async () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  canvas.getContext("2d")?.fillRect(0, 0, 16, 16);
  const png = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve);
  });
  siteIcon.url = URL.createObjectURL(png ?? new Blob());
});

const noop = () => {
  // These tests read the page, not what the box sends.
};

const LONG_PAGE =
  "https://www.freshworks.com/freshdesk/pricing/compare-plans/?tab=annual&currency=USD";
const LONG_PATH =
  "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs/HTML Pages/plan.html";

/** Each kind, written as the box's value has it, with what finds it on the page. */
const KINDS = [
  { selector: "[data-skill]", text: "[$ffmpeg](skill:ffmpeg)" },
  { selector: "[data-app]", text: "[Gmail](instrument://app/gmail)" },
  {
    selector: "[data-project]",
    text: "[Reading](instrument://project/prj_read)",
  },
  { selector: "[data-pasted]", text: pastedTextToken("x\n".repeat(40)) },
  { selector: "[data-path]", text: "~/notes/todo.md" },
  { selector: "[data-path]", text: '"/Users/mac-user/My Notes/plan.md"' },
  { selector: ".prompt-link", text: "https://example.com/pricing" },
  { selector: "[data-address-token]", text: LONG_PAGE },
  { selector: "[data-address-token]", text: `"${LONG_PATH}"` },
] as const;

/** The same kinds with more to show than a narrow box has room for. */
const LONG_KINDS = [
  "[Planning for the whole company next year](instrument://project/prj_long)",
  "[the page that compares every plan they sell](https://example.com/pricing)",
  '"/Users/mac-user/Notes/everything-we-know-about-the-launch-in-one-file.md"',
  pastedTextToken("Everything we know about the launch\n".repeat(40)),
];

/** Where a chip can stand: first on a line, in brackets, before a comma, and on each kind of list line. */
const LINES = ["", "- ", "10. ", "    - "].flatMap((marker) =>
  [...KINDS.map(({ text }) => text), ...LONG_KINDS].map(
    (text) => `${marker}${text} is (${text}), then ${text}, and more after it`,
  ),
);

const WIDTHS = Array.from({ length: 18 }, (_, step) => 170 + step * 23);

const middle = ({ bottom, top }: DOMRect) => (top + bottom) / 2;

/** What a line of the message has drawn out of place at the width it is at. */
function misplacedIn(line: HTMLElement) {
  const found: string[] = [];
  const room = line.getBoundingClientRect();
  if (line.scrollWidth > line.clientWidth + 1) {
    found.push("wider than the box");
  }
  const chips = [
    ...line.querySelectorAll<HTMLElement>(
      ":scope > [contenteditable=false]:not(.ProseMirror-widget)",
    ),
  ];
  const outside: { rect: DOMRect; text: string }[] = [];
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (chips.some((chip) => chip.contains(node))) {
      continue;
    }
    const text = node.textContent ?? "";
    for (let at = 0; at < text.length; at++) {
      if (text[at] === " ") {
        continue;
      }
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      outside.push({
        rect: range.getBoundingClientRect(),
        text: text[at] ?? "",
      });
    }
  }
  for (const chip of chips) {
    const box = chip.getBoundingClientRect();
    if (box.right > room.right + 1) {
      found.push("a chip past the box");
    }
    for (const part of chip.querySelectorAll("*")) {
      const { left, width } = part.getBoundingClientRect();
      if (width > 1 && left < box.left - 1) {
        found.push("a chip's insides left of it");
      }
    }
    if (
      outside.some(
        ({ rect }) =>
          rect.right > box.left + 1 &&
          rect.left < box.right - 1 &&
          middle(rect) > box.top &&
          middle(rect) < box.bottom,
      )
    ) {
      found.push("a chip over the words beside it");
    }
    // The characters drawn right before and after it in the document.
    const before = outside.findLast(({ rect }) => precedes(rect, box));
    const after = outside.find(({ rect }) => precedes(box, rect));
    if (chip.previousSibling?.textContent?.endsWith("(")) {
      if (before?.text !== "(" || middle(before.rect) < box.top) {
        found.push("a bracket left behind");
      }
    }
    if (/^[),]/.test(chip.nextSibling?.textContent ?? "")) {
      if (after === undefined || middle(after.rect) > box.bottom) {
        found.push("punctuation on the next line");
      }
    }
  }
  for (const icon of line.querySelectorAll(":scope > .ProseMirror-widget")) {
    const first = icon.nextElementSibling?.getClientRects()[0];
    const box = icon.getBoundingClientRect();
    if (box.width > 1 && first && Math.abs(middle(first) - middle(box)) > 8) {
      found.push("an icon left behind");
    }
  }
  return found;
}

/** Whether one box is read before another: on a line over it, or to its left on the same one. */
const precedes = (a: DOMRect, b: DOMRect) =>
  a.bottom <= b.top + 4 || (middle(a) < b.bottom && a.right <= b.left + 1);

async function renderMessage(value: string) {
  await renderInBrowser(
    <div className="flex w-150 flex-col">
      <PromptEditor
        apps={[{ name: "Gmail", slug: "gmail" }]}
        autoFocus={false}
        bounds={null}
        defaultValue={value}
        disabled={false}
        onChange={vi.fn()}
        onPaste={() => false}
        onSubmit={noop}
        projects={[
          { id: "prj_read", name: "Reading" },
          {
            id: "prj_long",
            name: "Planning for the whole company next year",
          },
        ]}
        skills={[
          {
            aliases: [],
            description: "Edit video and audio",
            id: "instrument:ffmpeg",
            name: "ffmpeg",
            path: "/skills/ffmpeg",
            qualifiedName: "ffmpeg",
            source: "instrument",
            title: "FFmpeg",
          },
        ]}
      />
    </div>,
  );
  const box = document.querySelector<HTMLElement>(".prompt-editor");
  if (!box) {
    throw new Error("The box did not render");
  }
  // Every icon the line draws has loaded, so it holds its room.
  await vi.waitUntil(() =>
    [...box.querySelectorAll("img")].every((img) => img.complete),
  );
  return box;
}

/** Each run of visible text in the box, one entry per line it is on. */
function textRuns(box: HTMLElement) {
  const runs: { bottom: number; top: number }[] = [];
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      !parent ||
      !node.textContent?.trim() ||
      parent.closest(".sr-only") ||
      Number.parseFloat(getComputedStyle(parent).fontSize) === 0
    ) {
      continue;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      runs.push({ bottom: rect.bottom, top: rect.top });
    }
  }
  return runs;
}

/** The box's lines: how tall each should be, and the bottom of every run of text on each. */
function lines(box: HTMLElement) {
  const paragraph = box.querySelector("p");
  if (!paragraph) {
    throw new Error("The box has no line");
  }
  const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight);
  const top = paragraph.getBoundingClientRect().top;
  const bottoms = new Map<number, number[]>();
  for (const run of textRuns(paragraph)) {
    const line = Math.floor(((run.top + run.bottom) / 2 - top) / lineHeight);
    bottoms.set(line, [...(bottoms.get(line) ?? []), run.bottom]);
  }
  return {
    bottoms: [...bottoms.values()],
    height: paragraph.getBoundingClientRect().height,
    lineHeight,
  };
}

/** Puts the caret just after the element, as a click past it would. */
function caretAfter(element: Element) {
  const selection = document.getSelection();
  // A token sits in an uneditable wrapper; the caret goes past the wrapper.
  let last = element;
  while (last.parentElement && last.parentElement.tagName !== "P") {
    last = last.parentElement;
  }
  if (!selection || !last.parentElement) {
    throw new Error("Nowhere to put the caret");
  }
  const range = document.createRange();
  range.setStartAfter(last);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

describe("what the reply box draws in a line", () => {
  it("sets every kind on its line's baseline, and makes no line taller", async () => {
    const box = await renderMessage(
      KINDS.map(({ text }) => `see ${text} then`).join(" "),
    );
    for (const { selector } of KINDS) {
      expect({ found: box.querySelector(selector) !== null, selector }).toEqual(
        {
          found: true,
          selector,
        },
      );
    }
    const { bottoms, height, lineHeight } = lines(box);
    expect(bottoms.length).toBeGreaterThan(1);
    for (const line of bottoms) {
      expect(Math.max(...line) - Math.min(...line)).toBeLessThan(0.5);
    }
    expect(height).toBe(bottoms.length * lineHeight);
  });

  it.each(KINDS)(
    "keeps $text as it was while words are typed after it",
    async ({ selector, text }) => {
      const box = await renderMessage(`see ${text} then`);
      const drawn = box.querySelector(selector);
      if (!drawn) {
        throw new Error(`${selector} is not on the page`);
      }
      box.focus();
      caretAfter(drawn);
      await new Promise(requestAnimationFrame);
      const hidden: string[] = [];
      const observer = new MutationObserver((mutations) => {
        for (const node of mutations.flatMap((m) => [...m.addedNodes])) {
          if (!(node instanceof HTMLElement)) {
            continue;
          }
          for (const element of [node, ...node.querySelectorAll("*")]) {
            if (element instanceof HTMLElement && element.hidden) {
              hidden.push(element.outerHTML.slice(0, 80));
            }
          }
        }
      });
      observer.observe(box, { childList: true, subtree: true });
      const { userEvent } = await import("vitest/browser");
      await userEvent.keyboard(" and");
      observer.disconnect();
      expect(hidden).toEqual([]);
      const { bottoms, height, lineHeight } = lines(box);
      for (const line of bottoms) {
        expect(Math.max(...line) - Math.min(...line)).toBeLessThan(0.5);
      }
      expect(height).toBe(bottoms.length * lineHeight);
    },
  );

  it("keeps every chip clear of its neighbors and with its punctuation, at any width", async () => {
    const box = await renderMessage(LINES.join("\n"));
    const column = box.parentElement;
    if (!column) {
      throw new Error("The box has no column");
    }
    const found = new Set<string>();
    for (const width of WIDTHS) {
      column.style.width = `${width}px`;
      const paragraphs = box.querySelectorAll<HTMLElement>("p");
      expect(paragraphs.length).toBe(LINES.length);
      paragraphs.forEach((line, index) => {
        for (const problem of misplacedIn(line)) {
          found.add(`${problem} (${LINES[index]?.slice(0, 40)})`);
        }
      });
    }
    expect([...found]).toEqual([]);
  });

  it("has every kind of chip the message can hold in the checks above", () => {
    const checked = new Set<string>();
    for (const { text } of KINDS) {
      withAddresses(promptDocFromText(text), "darwin").descendants((node) => {
        checked.add(node.type.name);
      });
    }
    const chips = Object.values(promptSchema.nodes).filter(
      (type) => type.isInline && type.isAtom && !type.isText,
    );
    expect(
      chips.map(({ name }) => name).filter((n) => !checked.has(n)),
    ).toEqual([]);
  });
});

describe("the same message once sent", () => {
  it("keeps brackets with their links, and wrapped list lines under their first word", async () => {
    const written = ["", "- ", "10. "].flatMap((marker) =>
      KINDS.map(
        ({ text }) =>
          `${marker}Read what it says on this page (${text}), then go on with the rest of the list`,
      ),
    );
    await renderInBrowser(
      <div
        className="text-[15px] leading-5.5 break-words whitespace-pre-wrap"
        data-slot="user-message-content"
        data-testid="sent"
      >
        <SkillMentionText text={written.join("\n")} />
      </div>,
    );
    const sent = document.querySelector<HTMLElement>("[data-testid=sent]");
    if (!sent) {
      throw new Error("The message did not render");
    }
    const items = [...sent.querySelectorAll<HTMLElement>(".message-list-line")];
    expect(items.length).toBe(2 * KINDS.length);
    expect(bracketsIn(sent).length).toBe(written.length);
    const found = new Set<string>();
    // From where a path short enough to stay on one line fits on one.
    for (const width of WIDTHS.filter((each) => each > 320)) {
      sent.style.width = `${width}px`;
      if (sent.scrollWidth > sent.clientWidth + 1) {
        found.add(`wider than the message at ${width}`);
      }
      for (const { icon, open } of bracketsIn(sent)) {
        if (Math.abs(middle(open) - middle(icon)) > 11) {
          found.add("a bracket left behind");
        }
      }
      for (const item of items) {
        for (const problem of hangingIn(item)) {
          found.add(problem);
        }
      }
    }
    expect([...found]).toEqual([]);
  });
});

/** Each opening bracket, and the first thing drawn after it. */
function bracketsIn(sent: HTMLElement) {
  const found: { icon: DOMRect; open: DOMRect }[] = [];
  const walker = document.createTreeWalker(sent, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent?.lastIndexOf("(") ?? -1;
    if (at === -1 || at !== (node.textContent?.length ?? 0) - 1) {
      continue;
    }
    const open = document.createRange();
    open.setStart(node, at);
    open.setEnd(node, at + 1);
    const next =
      node.nextSibling instanceof Element
        ? node.nextSibling
        : node.parentElement?.nextElementSibling;
    const first = next?.querySelector("img, svg, bdi") ?? next;
    const icon = first?.getClientRects()[0];
    if (icon) {
      found.push({ icon, open: open.getBoundingClientRect() });
    }
  }
  return found;
}

/** Where a wrapped line of a list item starts anywhere but under its first word. */
function hangingIn(item: HTMLElement) {
  const text = item.firstChild;
  const marker = /^\S+ /.exec(text?.textContent ?? "")?.[0].length;
  if (!text || marker === undefined) {
    throw new Error("The item has no marker");
  }
  const word = document.createRange();
  word.setStart(text, marker);
  word.setEnd(text, marker + 1);
  const { bottom, left } = word.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(item);
  const starts = new Map<number, number>();
  for (const rect of range.getClientRects()) {
    if (rect.width > 1 && rect.top > bottom - 4 && rect.height < 23) {
      const line = Math.round(middle(rect) / 22);
      starts.set(line, Math.min(starts.get(line) ?? Infinity, rect.left));
    }
  }
  return [...starts.values()]
    .filter((start) => start < left - 1.5)
    .map(() => "a list line under its marker");
}
