import { renderInBrowser } from "@/tests/render-browser";
import { untilStill } from "@/tests/until-still";
import { afterEach, expect, it, vi } from "vitest";

import "../../styles/globals.css";
import agreementUrl from "../../../tests/fixtures/marked-up-agreement.docx?url";
import deckUrl from "../../../tests/fixtures/thirty-slides.pptx?url";
import { DocxViewer } from "./docx-viewer";
import { PptxViewer } from "./pptx-viewer";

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

const DOCUMENTS = [
  {
    file: "a Word document",
    page: "[data-docx-page-index]",
    scroller: "[data-docx-find-root]",
    viewer: <DocxViewer filename="agreement.docx" url={agreementUrl} />,
  },
  {
    file: "a deck",
    page: "[data-rpv-slide-index]",
    scroller: ".rpv-viewport",
    viewer: <PptxViewer filename="slides.pptx" url={deckUrl} />,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

/** The document open and scrolled down, and a way to read what is at a point of it. */
async function openScrolled({
  page,
  scroller: scrollerSelector,
  viewer,
}: (typeof DOCUMENTS)[number]) {
  const screen = await renderInBrowser(
    <div className="flex flex-col" style={{ height: 500, width: 700 }}>
      {viewer}
    </div>,
  );
  const find = () => document.querySelector<HTMLElement>(scrollerSelector);
  await expect
    .poll(() => find()?.scrollHeight ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(1200);
  const scroller = find() ?? document.body;
  // Off the page's middle, so a zoom around anything else shows.
  scroller.scrollTo({ top: 540 });
  await untilStill(() =>
    JSON.stringify(
      [...document.querySelectorAll(page)].map((element) => [
        element.getBoundingClientRect().top,
        element.textContent,
      ]),
    ),
  );
  const view = scroller.getBoundingClientRect();
  const middle = {
    x: view.left + view.width / 2,
    y: view.top + view.height / 2,
  };
  const pages = () => [...document.querySelectorAll(page)];
  const read = pages().find((element) => {
    const { bottom, top } = element.getBoundingClientRect();
    return top <= middle.y && bottom >= middle.y;
  });
  const index = pages().indexOf(read ?? document.body);
  expect(index).not.toBe(-1);
  const name = read?.getAttribute(page.slice(1, -1));
  /** How wide the page read is on screen, and how far down it a point is, in pixels of the page as it was. */
  const height = read?.getBoundingClientRect().height ?? 0;
  const readAt = (y: number) => {
    const box = document
      .querySelector(`${page.slice(0, -1)}="${name}"]`)
      ?.getBoundingClientRect();
    return box
      ? { down: ((y - box.top) / box.height) * height, width: box.width }
      : { down: Number.NaN, width: 0 };
  };
  return { middle, readAt, screen, scroller };
}

/** What `read` answers in each frame until the page has been one width for some. */
async function framesUntilStill(
  read: () => { down: number; width: number },
  wait = 12,
) {
  const frames = [read()];
  let still = 0;
  while (still < wait) {
    await nextFrame();
    const now = read();
    still = now.width === frames.at(-1)?.width ? still + 1 : 0;
    frames.push(now);
  }
  return frames;
}

it.each(DOCUMENTS)(
  "glides $file to a new level around the middle of the view, pressed again midway too",
  async (opened) => {
    const { middle, readAt, screen } = await openScrolled(opened);
    const zoomIn = screen.getByRole("button", { name: "Zoom In" }).element();
    const before = readAt(middle.y);
    const press = () => {
      if (zoomIn instanceof HTMLElement) {
        zoomIn.click();
      }
    };
    const glides = vi.spyOn(Element.prototype, "animate");
    press();
    setTimeout(press, 60);
    const frames = await framesUntilStill(() => readAt(middle.y));

    const widths = frames.map(({ width }) => Math.round(width));
    expect(widths.at(-1)).toBeGreaterThan(before.width * 1.1);
    // Every frame a little wider than the last, with none thrown back.
    expect(widths).toEqual(widths.toSorted((a, b) => a - b));
    // Asked of the page, since a busy computer may paint no frame between the
    // two sizes.
    expect(glides).toHaveBeenCalled();
    for (const { down } of frames) {
      expect(Math.abs(down - before.down)).toBeLessThan(3);
    }
  },
);

it.each(DOCUMENTS)("zooms $file under a trackpad pinch", async (opened) => {
  const { middle, readAt, screen, scroller } = await openScrolled(opened);
  const at = { x: middle.x + 80, y: middle.y - 90 };
  const before = readAt(at.y);
  const level = screen.getByRole("button", { exact: true, name: "Zoom" });
  const levelBefore = level.element().textContent;
  for (let step = 0; step < 6; step += 1) {
    scroller.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: at.x,
        clientY: at.y,
        ctrlKey: true,
        deltaY: -5,
      }),
    );
    await nextFrame();
  }
  // Under the fingers, before it is laid out again.
  expect(readAt(at.y).width / before.width).toBeCloseTo(Math.exp(0.3), 1);
  await expect.element(level).not.toHaveTextContent(levelBefore);
  const frames = await framesUntilStill(() => readAt(at.y));
  for (const { down, width } of frames) {
    expect(Math.abs(down - before.down)).toBeLessThan(3);
    expect(width / before.width).toBeCloseTo(Math.exp(0.3), 1);
  }
});

it("keeps the top of a document's view on its words as the panel is resized", async () => {
  const { readAt, scroller } = await openScrolled(
    DOCUMENTS[0] ?? expect.unreachable(),
  );
  const { top } = scroller.getBoundingClientRect();
  const before = readAt(top);
  const panel = scroller.closest<HTMLElement>("[style*='700px']");
  if (panel) {
    panel.style.width = "480px";
  }
  await expect.poll(() => readAt(top).width).toBeLessThan(before.width);
  const frames = await framesUntilStill(() => readAt(top));
  expect(Math.abs((frames.at(-1)?.down ?? 0) - before.down)).toBeLessThan(3);
});
