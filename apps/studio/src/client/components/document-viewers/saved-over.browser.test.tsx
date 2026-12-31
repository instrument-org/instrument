import sqliteWasmUrl from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";
import { editedZip } from "@/tests/edited-zip";
import { renderInBrowser } from "@/tests/render-browser";
import { untilStill } from "@/tests/until-still";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import "../../styles/globals.css";
import agreementUrl from "../../../tests/fixtures/marked-up-agreement.docx?url";
import deckUrl from "../../../tests/fixtures/thirty-slides.pptx?url";
import { DocxViewer } from "./docx-viewer";
import { JsonlViewer } from "./jsonl-viewer";
import { NotebookViewer } from "./notebook-viewer";
import { PptxViewer } from "./pptx-viewer";
import { SqliteViewer } from "./sqlite-viewer";

vi.mock("@/client/lib/document-viewers", () => ({
  SQLITE_WASM_URL: sqliteWasmUrl,
}));

const urlOf = (data: BlobPart) => URL.createObjectURL(new Blob([data]));

const lines = (count: number) =>
  Array.from({ length: count }, (_, row) =>
    JSON.stringify({ bed: `Garden bed ${row}`, plants: row }),
  ).join("\n");

const notebook = (count: number) =>
  JSON.stringify({
    cells: Array.from({ length: count }, (_, cell) => ({
      cell_type: "code",
      execution_count: cell,
      id: `cell-${cell}`,
      metadata: {},
      outputs: [],
      source: [`water_bed_number(${cell})`],
    })),
    metadata: {},
    nbformat: 4,
    nbformat_minor: 5,
  });

async function database(count: number) {
  const { default: init } = await import("@sqlite.org/sqlite-wasm");
  // The published types leave out the options an Emscripten module takes.
  const sqlite3 = await (init as (options: object) => ReturnType<typeof init>)({
    locateFile: () => sqliteWasmUrl,
  });
  const db = new sqlite3.oo1.DB();
  db.exec("CREATE TABLE beds (name TEXT)");
  for (let row = 0; row < count; row += 1) {
    db.exec({
      bind: [`Garden bed ${row}`],
      sql: "INSERT INTO beds VALUES (?)",
    });
  }
  const bytes = new Uint8Array(sqlite3.capi.sqlite3_js_db_export(db));
  db.close();
  return bytes;
}

/** Where each run of words in the panel is on screen, a picture over the document first. */
function wordsOnScreen(panel: Element) {
  const root = panel.querySelector("[data-held-picture]") ?? panel;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = new Map<string, number>();
  while (walker.nextNode()) {
    const { parentElement, textContent } = walker.currentNode;
    const words = textContent?.trim() ?? "";
    if (
      words.length > 5 &&
      parentElement?.checkVisibility({ visibilityProperty: true })
    ) {
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      found.set(words, range.getBoundingClientRect().top);
    }
  }
  return found;
}

/** Settles as the next frame is about to be painted, with all it runs first done. */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      const last = new ResizeObserver(() => {
        last.disconnect();
        resolve();
      });
      last.observe(document.body);
    });
  });

const docx = (url: string) => (
  <DocxViewer filename="agreement.docx" url={url} />
);
const pptx = (url: string) => <PptxViewer filename="beds.pptx" url={url} />;

it.each<{
  file: string;
  first: () => Promise<string> | string;
  isSavedShown: (panel: Element) => boolean;
  next: () => Promise<string> | string;
  scroller: string;
  viewer: (url: string) => ReactNode;
}>([
  {
    file: "a Word document",
    first: () => agreementUrl,
    isSavedShown: (panel) => panel.textContent.includes("Agreed terms"),
    next: () =>
      editedZip(agreementUrl, "word/document.xml", (xml) =>
        // Below what is being read, which it would move if it were above.
        xml.replace(
          /(?=<w:sectPr(?!.*<w:sectPr))/s,
          "<w:p><w:r><w:t>Agreed terms</w:t></w:r></w:p>",
        ),
      ),
    scroller: "[data-docx-find-root]",
    viewer: docx,
  },
  {
    file: "a deck with other words",
    first: () => deckUrl,
    isSavedShown: (panel) => panel.textContent.includes("Bed 3"),
    next: () =>
      editedZip(deckUrl, "ppt/slides/slide3.xml", (xml) =>
        xml.replace("Slide 3", "Bed 3"),
      ),
    scroller: ".rpv-viewport",
    viewer: pptx,
  },
  {
    file: "a deck with another shape",
    first: () => deckUrl,
    isSavedShown: (panel) => panel.textContent.includes("Bed 3"),
    next: () =>
      editedZip(deckUrl, "ppt/slides/slide3.xml", (xml) =>
        xml.replace(
          /<p:sp>.*?<\/p:sp>/s,
          (shape) => `${shape}${shape.replace("Slide 3", "Bed 3")}`,
        ),
      ),
    scroller: ".rpv-viewport",
    viewer: pptx,
  },
  {
    file: "JSON lines",
    first: () => urlOf(lines(200)),
    isSavedShown: (panel) => panel.textContent.includes("201"),
    next: () => urlOf(lines(201)),
    scroller: "[role=grid]",
    viewer: (url) => <JsonlViewer url={url} />,
  },
  {
    file: "a database",
    first: async () => urlOf(await database(200)),
    isSavedShown: (panel) => panel.textContent.includes("201"),
    next: async () => urlOf(await database(201)),
    scroller: "[role=grid]",
    viewer: (url) => <SqliteViewer url={url} />,
  },
  {
    file: "a notebook",
    first: () => urlOf(notebook(60)),
    isSavedShown: (panel) => panel.textContent.includes("61 cells"),
    next: () => urlOf(notebook(61)),
    scroller: ".overflow-auto, .overflow-y-auto",
    viewer: (url) => <NotebookViewer url={url} />,
  },
])(
  "has the same words on screen all through a save of $file",
  async ({ first, isSavedShown, next, scroller, viewer }) => {
    const draw = (url: string) => (
      <div
        className="flex flex-col"
        data-testid="panel"
        style={{ height: 500, width: 700 }}
      >
        {viewer(url)}
      </div>
    );
    const nextUrl = await next();
    const screen = await renderInBrowser(draw(await first()));
    const panel = screen.getByTestId("panel").element();
    await expect
      .poll(
        () => {
          const found = panel.querySelector(scroller);
          return (found?.scrollHeight ?? 0) - (found?.clientHeight ?? 0);
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(700);
    panel.querySelector(scroller)?.scrollTo({ top: 500 });
    await untilStill(() => JSON.stringify([...wordsOnScreen(panel)]));
    const view = panel.getBoundingClientRect();
    const [read] = [...wordsOnScreen(panel)].filter(
      ([, top]) => top > view.top + 60 && top < view.bottom - 30,
    );
    const [words, place] = read ?? ["", 0];
    expect(words).not.toBe("");

    await screen.rerender(draw(nextUrl));
    const places: (number | undefined)[] = [];
    let framesAfter = 0;
    while (framesAfter < 20) {
      await nextFrame();
      places.push(wordsOnScreen(panel).get(words));
      framesAfter +=
        isSavedShown(panel) && !panel.querySelector("[data-held-picture]")
          ? 1
          : 0;
    }
    // Rounded, since a page can land between two pixels.
    const moved = places.map((top) =>
      top === undefined ? "gone" : Math.round(top - place),
    );
    expect(moved.filter((by) => by !== 0)).toEqual([]);
  },
);
