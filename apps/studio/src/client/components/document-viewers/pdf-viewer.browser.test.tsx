import pdfiumWasmUrl from "@embedpdf/pdfium/pdfium.wasm?url";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import { PdfViewer } from "./pdf-viewer";

// The app serves the engine from its own protocol, which only the main
// process answers; here it comes from the package.
vi.mock("@/client/lib/document-viewers", () => ({
  PDFIUM_WASM_URL: pdfiumWasmUrl,
}));
// The worker engine never answers under the test runner, so pdfium runs on the
// page instead; what is under test is the viewer around it.
vi.mock("@embedpdf/engines/pdfium-worker-engine", async () => ({
  createPdfiumEngine: (await import("@embedpdf/engines/pdfium-direct-engine"))
    .createPdfiumEngine,
}));

/** A PDF of `pages` letter-sized pages, each with one line of text. */
function pdfOf(pages: number): string {
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${pages} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let index = 0; index < pages; index++) {
    const content = `BT /F1 24 Tf 72 700 Td (Page ${index + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  return pdfUrl(objects);
}

/** A one-page PDF whose only content is a text field or a stamp, as a red box. */
function pdfWithRedBox(kind: "field" | "stamp"): string {
  const look = "1 0 0 rg 0 0 400 200 re f";
  return pdfUrl([
    kind === "field"
      ? "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>"
      : "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>",
    `<< /Type /Annot ${kind === "field" ? "/Subtype /Widget /FT /Tx /T (name) /V (Rowan)" : "/Subtype /Stamp"} /F 4 /P 3 0 R /Rect [100 500 500 700] /AP << /N 5 0 R >> >>`,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 400 200] /Length ${look.length} >>\nstream\n${look}\nendstream`,
  ]);
}

/** The address of a PDF of `objects`, numbered from 1, the first its catalog. */
function pdfUrl(objects: string[]): string {
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return URL.createObjectURL(new Blob([body], { type: "application/pdf" }));
}

/** The end of the next scroll of `element`. */
const scrollEnd = (element: HTMLElement) =>
  new Promise((resolve) => {
    element.addEventListener("scrollend", resolve, { once: true });
  });

// A click on a page put the focus on a wrapper around the scrolling viewport,
// and the browser scrolls the focused element and its ancestors, never what
// is inside it: Space did nothing.
it("scrolls a page down on Space once a page is clicked", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 500 }}>
      <PdfViewer filename="long.pdf" url={pdfOf(4)} />
    </div>,
  );
  const viewport = await vi.waitFor(
    () => {
      const found = document.querySelector<HTMLElement>("[data-file-scroller]");
      if (!found || found.scrollHeight <= found.clientHeight) {
        throw new Error("the document has not laid out yet");
      }
      return found;
    },
    { timeout: 10_000 },
  );

  await userEvent.click(viewport);
  // Most of a screen at a time, the way Space scrolls a page.
  const screen = viewport.clientHeight / 2;
  // Each press scrolls smoothly, and a press while the last one is still
  // moving can be lost to it, so each waits for the last to come to rest.
  let settled = scrollEnd(viewport);
  await userEvent.keyboard(" ");
  await vi.waitFor(() => {
    expect(viewport.scrollTop).toBeGreaterThan(screen);
  });
  await settled;

  settled = scrollEnd(viewport);
  await userEvent.keyboard("{Shift>} {/Shift}");
  await vi.waitFor(() => {
    expect(viewport.scrollTop).toBeLessThan(screen);
  });
  await settled;
});

// The search plugin marks which match is current but never scrolls to it, so
// a match on a page out of view was found and highlighted where no one saw it.
it("scrolls to the current search match", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="long.pdf" url={pdfOf(6)} />
    </div>,
  );
  const viewport = await vi.waitFor(
    () => {
      const found = document.querySelector<HTMLElement>("[data-file-scroller]");
      if (!found || found.scrollHeight <= found.clientHeight) {
        throw new Error("the document has not laid out yet");
      }
      return found;
    },
    { timeout: 10_000 },
  );
  const field = page.getByRole("textbox", { name: "Search" });
  const pageHeight = viewport.scrollHeight / 6;

  await field.fill("Page 6");
  await vi.waitFor(() => {
    expect(viewport.scrollTop).toBeGreaterThan(pageHeight * 4);
  });

  await field.fill("Page");
  await vi.waitFor(() => {
    expect(viewport.scrollTop).toBeLessThan(pageHeight);
  });

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    expect(viewport.scrollTop).toBeGreaterThan(pageHeight / 2);
  });
});

const slowDown = async (rate: number) => {
  await cdp().send("Emulation.setCPUThrottlingRate", { rate });
};
const scroller = () =>
  document.querySelector<HTMLElement>("[data-file-scroller]");
/** The scroller of the document that opens after `not`, once its pages are laid out. */
const opened = async (not?: HTMLElement) => {
  await expect
    .poll(
      () => {
        const found = scroller();
        return found !== not && found
          ? found.scrollHeight > found.clientHeight
          : false;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  const found = scroller();
  if (!found) {
    throw new Error("no document");
  }
  return found;
};

// Each address of a file opens the document again: one the file is written,
// renamed or moved to.
it("stays at the page, the scroll position and the zoom it was at when the file opens again", async () => {
  // Slow enough that the file is written again in the frame it is scrolled in.
  await slowDown(4);
  onTestFinished(() => slowDown(1));
  const at = (url: string) => (
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer atPage={2} filename="long.pdf" url={url} />
    </div>
  );
  const screen = await renderInBrowser(at(pdfOf(9)));
  const first = await opened();
  await expect.poll(() => first.scrollTop).toBeGreaterThan(0);
  const zoomIn = screen.getByRole("button", { name: "Zoom In" });
  await userEvent.click(zoomIn);
  await userEvent.click(zoomIn);
  const zoom = screen.getByRole("button", { exact: true, name: "Zoom" });
  const level = zoom.element().textContent;
  const height = first.scrollHeight;
  first.scrollTo({ behavior: "instant", left: 40, top: height * 0.6 + 123 });
  await expect.poll(() => first.scrollTop).toBeGreaterThan(height * 0.6);
  const { scrollLeft, scrollTop } = first;
  await expect
    .element(screen.getByRole("textbox", { name: "Current page" }))
    .toHaveValue("6");

  // Moved, and moved on before the document at the first address is up.
  await screen.rerender(at(pdfOf(9)));
  await screen.rerender(at(pdfOf(9)));
  const second = await opened(first);
  await expect.poll(() => second.scrollTop).toBeCloseTo(scrollTop, 0);
  expect(second.scrollLeft).toBeCloseTo(scrollLeft, 0);
  expect(zoom.element().textContent).toBe(level);

  // Written with fewer pages, at a place it still has.
  await screen.rerender(at(pdfOf(7)));
  const third = await opened(second);
  await expect.poll(() => third.scrollTop).toBeCloseTo(scrollTop, 0);

  // And with fewer than that, at the last one.
  await screen.rerender(at(pdfOf(3)));
  const fourth = await opened(third);
  await expect
    .poll(() => fourth.scrollTop)
    .toBeGreaterThan((fourth.scrollHeight / 3) * 1.9);
});

it("goes to a page asked for while the file is opening again, at the zoom it was at", async () => {
  const at = (atPage: number, url: string) => (
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer atPage={atPage} filename="long.pdf" url={url} />
    </div>
  );
  const screen = await renderInBrowser(at(2, pdfOf(9)));
  const first = await opened();
  await expect.poll(() => first.scrollTop).toBeGreaterThan(0);
  await userEvent.click(screen.getByRole("button", { name: "Zoom In" }));
  const zoom = screen.getByRole("button", { exact: true, name: "Zoom" });
  const level = zoom.element().textContent;

  const written = pdfOf(9);
  await screen.rerender(at(2, written));
  await screen.rerender(at(7, written));
  const second = await opened(first);
  await expect
    .element(screen.getByRole("textbox", { name: "Current page" }))
    .toHaveValue("7");
  expect(second.scrollTop).toBeGreaterThan((second.scrollHeight / 9) * 5.5);
  expect(zoom.element().textContent).toBe(level);
});

it.each([
  { kind: "field", what: "what a form's fields have in them" },
  { kind: "stamp", what: "a signature or mark put on the page" },
] as const)("shows $what", async ({ kind }) => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 500 }}>
      <PdfViewer filename="form.pdf" url={pdfWithRedBox(kind)} />
    </div>,
  );
  await vi.waitFor(
    async () => {
      const picture = document.querySelector<HTMLImageElement>(
        "[data-file-scroller] img",
      );
      if (!picture) {
        throw new Error("the page has no picture yet");
      }
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext("2d");
      context?.drawImage(picture, 0, 0);
      // The middle of the field: 300 of 612 across, 192 of 792 down.
      const pixel = context?.getImageData(
        Math.round((canvas.width * 300) / 612),
        Math.round((canvas.height * 192) / 792),
        1,
        1,
      ).data;
      expect([...(pixel ?? [])]).toEqual([255, 0, 0, 255]);
    },
    { timeout: 10_000 },
  );
});

it("turns a page its PDF turns on its side", async () => {
  const url = pdfUrl([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Rotate 90 >>",
  ]);
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 700, width: 700 }}>
      <PdfViewer filename="scan.pdf" url={url} />
    </div>,
  );
  const picture = await vi.waitFor(
    () => {
      const found = document.querySelector("[data-file-scroller] img");
      if (!found) {
        throw new Error("the page has no picture yet");
      }
      return found;
    },
    { timeout: 10_000 },
  );
  const sheet = picture.closest(".bg-white")?.getBoundingClientRect();
  const shown = picture.getBoundingClientRect();
  expect(shown.width / shown.height).toBeCloseTo(800 / 600, 2);
  expect([shown.left, shown.top, shown.width]).toEqual([
    expect.closeTo(sheet?.left ?? 0, 0),
    expect.closeTo(sheet?.top ?? 0, 0),
    expect.closeTo(sheet?.width ?? 0, 0),
  ]);
  // Turned clockwise: the picture's own rightward axis points down.
  const turn = new DOMMatrix(
    getComputedStyle(picture.parentElement ?? picture).transform,
  );
  expect([Math.round(turn.a), Math.round(turn.b)]).toEqual([0, 1]);
});

// The scroll that holds the view's middle is made on the next frame, so pages
// resized any later than the press show another part of the document first.
it("resizes the pages in the press that zooms them", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="long.pdf" url={pdfOf(4)} />
    </div>,
  );
  const zoomIn = page.getByRole("button", { name: "Zoom In" });
  await expect.element(zoomIn, { timeout: 10_000 }).toBeEnabled();
  const sheet = await vi.waitFor(
    () => {
      const found = document.querySelector("[data-file-scroller] .bg-white");
      if (!found) {
        throw new Error("the document has not laid out yet");
      }
      return found;
    },
    { timeout: 10_000 },
  );
  const before = sheet.getBoundingClientRect().width;
  zoomIn.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(sheet.getBoundingClientRect().width).toBeGreaterThan(before);
});
