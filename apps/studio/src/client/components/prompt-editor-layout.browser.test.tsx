import { renderInBrowser } from "@/tests/render-browser";
import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PromptEditor } from "./prompt-editor";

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
        projects={[{ id: "prj_read", name: "Reading" }]}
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
  const parent = element.parentNode;
  if (!selection || !parent) {
    throw new Error("Nowhere to put the caret");
  }
  // Past a path's hidden closing quote too, where a click past it lands.
  let last = element;
  while (last.nextElementSibling?.matches("[data-path-quote], [data-folded]")) {
    last = last.nextElementSibling;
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
});
