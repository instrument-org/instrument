import engineWasmUrl from "@embedpdf/engine-runtime-wasm32/embedpdf.wasm?url";
import { ScreenVisitContext } from "@/client/components/window/screen-visit";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import { FilePreviewFallback } from "../file-preview-fallback";
import { PdfViewer } from "./pdf-viewer";
import { ViewerSurface } from "./viewer-surface";

// The app serves the engine from its own protocol, which only the main
// process answers; here it comes from the package.
vi.mock("@/client/lib/document-viewers", () => ({
  PDF_ENGINE_WASM_URL: engineWasmUrl,
}));

let made = 0;
/**
 * A PDF of `pages` letter-sized pages, each with one line of text. No two are
 * the same bytes, which a file opened again would be left alone for.
 */
function pdfOf(pages: number): string {
  made += 1;
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${pages} >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Made ${made} >>`,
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

/**
 * Six pages with a table of contents. The first has a link to a site and one
 * to halfway down page 5; the contents has "Start" on page 1, holding
 * "Seeds" on page 3, and "End" on page 6.
 */
function pdfWithLinksAndContents(): string {
  const pageOf = (index: number) => `${3 + index} 0 R`;
  return pdfUrl([
    "<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: 6 }, (_, index) => pageOf(index)).join(" ")}] /Count 6 >>`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [9 0 R 10 0 R] >>",
    ...Array.from(
      { length: 5 },
      () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
    ),
    "<< /Type /Annot /Subtype /Link /Rect [100 700 300 740] /A << /S /URI /URI (https://example.com/garden) >> >>",
    `<< /Type /Annot /Subtype /Link /Rect [100 600 300 640] /Dest [${pageOf(4)} /XYZ 0 396 0] >>`,
    "<< /Type /Outlines /First 12 0 R /Last 14 0 R /Count 2 >>",
    `<< /Title (Start) /Parent 11 0 R /Next 14 0 R /First 13 0 R /Last 13 0 R /Count -1 /Dest [${pageOf(0)} /Fit] >>`,
    `<< /Title (Seeds) /Parent 12 0 R /Dest [${pageOf(2)} /Fit] >>`,
    `<< /Title (End) /Parent 11 0 R /Prev 12 0 R /Dest [${pageOf(5)} /Fit] >>`,
  ]);
}

/** A one-page PDF that opens with the password "garden". */
const LOCKED_PDF =
  "data:application/pdf;base64,JVBERi0xLjcKJcK1wrYKJSBXcml0dGVuIGJ5IE11UERGIDEuMjguNwoKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFIvSW5mbzw8L1Byb2R1Y2VyPEZCNjREMjgwQ0ZGMTc2NDA2NENEQUZERD4+Pj4+CmVuZG9iagoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0NvdW50IDEvS2lkc1s0IDAgUl0+PgplbmRvYmoKCjMgMCBvYmoKPDwvRm9udDw8L2hlbHYgNSAwIFI+Pj4+CmVuZG9iagoKNCAwIG9iago8PC9UeXBlL1BhZ2UvTWVkaWFCb3hbMCAwIDIwMCAyMDBdL1JvdGF0ZSAwL1Jlc291cmNlcyAzIDAgUi9QYXJlbnQgMiAwIFIvQ29udGVudHNbNiAwIFJdPj4KZW5kb2JqCgo1IDAgb2JqCjw8L1R5cGUvRm9udC9TdWJ0eXBlL1R5cGUxL0Jhc2VGb250L0hlbHZldGljYS9FbmNvZGluZy9XaW5BbnNpRW5jb2Rpbmc+PgplbmRvYmoKCjYgMCBvYmoKPDwvTGVuZ3RoIDU3L0ZpbHRlci9GbGF0ZURlY29kZT4+CnN0cmVhbQrouJO7h9CsH8XsliRmB/HYFkXwhPgCblQl3SvKnRzF/hRrxZsKv19mDYCFBRcftbHSs7ZzmV0rhVAKZW5kc3RyZWFtCmVuZG9iagoKeHJlZgowIDcKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDQyIDAwMDAwIG4gCjAwMDAwMDAxMzIgMDAwMDAgbiAKMDAwMDAwMDE4NCAwMDAwMCBuIAowMDAwMDAwMjI1IDAwMDAwIG4gCjAwMDAwMDAzMzIgMDAwMDAgbiAKMDAwMDAwMDQyMSAwMDAwMCBuIAoKdHJhaWxlcgo8PC9TaXplIDcvUm9vdCAxIDAgUi9JRFs8Qjc1M0I5NzVCMjU1MkU0NUFDOTFGMEE5QkI3MTk1NTg+PDJBRDFCMzQzQzJDMzY5MzIzQkQ2NThBOUM3RThERjREPl0vRW5jcnlwdDw8L0ZpbHRlci9TdGFuZGFyZC9SIDMvViAyL0xlbmd0aCAxMjgvUCAtNC9FbmNyeXB0TWV0YWRhdGEgdHJ1ZS9PPEVEMUI1NUI5RUM4NEFENjUzMDI1MENBNTNDNEYzOURGQzUxRjdDNjlEN0YzQUM3QTk3MDkxQzhGMTAxQTQ2RDM+L1U8NjYxNUIyQ0VEM0JGNUU4RjA2ODM3RTFBQzczN0E4MDAyOEJGNEU1RTRFNzU4QTQxNjQwMDRFNTZGRkZBMDEwOD4+Pj4+CnN0YXJ0eHJlZgo1NDYKJSVFT0YK";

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

const GAP = 16;

const pagesIn = (root: ParentNode = document) => [
  ...root.querySelectorAll<HTMLElement>("[data-pdf-page]"),
];

/**
 * Where the top of the view is, in pages from the start of a document whose
 * pages are all one size: 2.5 is halfway down the third.
 */
function place() {
  const area = document.querySelector("[data-screen-scroll]");
  const sheet = pagesIn(area ?? undefined)[0];
  if (!area || !sheet) {
    return Number.NaN;
  }
  const box = sheet.getBoundingClientRect();
  const scale = box.width / 612;
  return (
    Number(sheet.dataset.pdfPage) -
    1 +
    (area.getBoundingClientRect().top - box.top) / (box.height + GAP * scale)
  );
}

/** Waits for a document to be laid out, one other than `not` when given. */
async function opened(not?: HTMLElement) {
  return await vi.waitFor(
    () => {
      const sheet = pagesIn()[0];
      if (!sheet || sheet === not) {
        throw new Error("the document has not laid out yet");
      }
      return sheet;
    },
    { timeout: 10_000 },
  );
}

/** Waits for the pages to come to rest. */
async function atRest() {
  let last = Number.NaN;
  await vi.waitFor(async () => {
    const before = place();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    last = place();
    expect(last).toBe(before);
  });
  return last;
}

// The pages are moved by the viewer, so the browser scrolls nothing for a key.
it("scrolls most of a screen on Space once a page is clicked", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 500 }}>
      <PdfViewer filename="long.pdf" url={pdfOf(4)} />
    </div>,
  );
  await userEvent.click(await opened());
  const start = await atRest();

  await userEvent.keyboard(" ");
  await expect.poll(place).toBeGreaterThan(start + 0.3);
  await atRest();
  await userEvent.keyboard("{Shift>} {/Shift}");
  await expect.poll(place).toBeCloseTo(start, 2);
  await userEvent.keyboard("{End}");
  await expect.poll(place).toBeGreaterThan(3);
});

it("scrolls to the current search match", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="long.pdf" url={pdfOf(6)} />
    </div>,
  );
  await opened();
  const field = page.getByRole("textbox", { name: "Search" });

  await field.fill("Page 6");
  await expect.poll(place).toBeGreaterThan(4);

  await field.fill("Page 1");
  await expect.poll(place).toBeLessThan(1);

  await field.fill("Page");
  await expect.element(page.getByText("1 of 6")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.poll(place).toBeGreaterThan(0.5);
});

const slowDown = async (rate: number) => {
  await cdp().send("Emulation.setCPUThrottlingRate", { rate });
};

/** Moves the view as a wheel over it does. */
function wheel(deltaX: number, deltaY: number) {
  const area = document.querySelector("[data-screen-scroll] > *");
  const box = area?.getBoundingClientRect() ?? new DOMRect();
  area?.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      clientX: box.left + 100,
      clientY: box.top + 100,
      deltaX,
      deltaY,
    }),
  );
}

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
  await expect.poll(place).toBeCloseTo(1, 1);
  const zoomIn = screen.getByRole("button", { name: "Zoom In" });
  await userEvent.click(zoomIn);
  await userEvent.click(zoomIn);
  await atRest();
  const zoom = screen.getByRole("button", { exact: true, name: "Zoom" });
  const level = zoom.element().textContent;
  wheel(40, first.getBoundingClientRect().height * 4.6);
  await expect.poll(place).toBeGreaterThan(5);
  const top = await atRest();
  const left = pagesIn()[0]?.getBoundingClientRect().left ?? 0;

  // Moved, and moved on before the document at the first address is up.
  const before = pagesIn()[0];
  await screen.rerender(at(pdfOf(9)));
  await screen.rerender(at(pdfOf(9)));
  const second = await opened(before);
  expect(place()).toBeCloseTo(top, 2);
  expect(second.getBoundingClientRect().left).toBeCloseTo(left, 0);
  expect(zoom.element().textContent).toBe(level);

  // Written with fewer pages, at a place it still has.
  await screen.rerender(at(pdfOf(7)));
  const third = await opened(second);
  expect(place()).toBeCloseTo(top, 2);

  // And with fewer than that, at the last one.
  await screen.rerender(at(pdfOf(3)));
  await opened(third);
  expect(place()).toBeGreaterThan(1.9);
});

it("stays at the place and the zoom it was at when its tab is drawn afresh", async () => {
  const url = pdfOf(9);
  const drawn = (
    <ScreenVisitContext value={{ tabId: "tab_1", visitId: "tab_1" }}>
      <div
        className="relative flex flex-col"
        style={{ height: 400, width: 700 }}
      >
        <PdfViewer filename="long.pdf" url={url} />
      </div>
    </ScreenVisitContext>
  );
  const screen = await renderInBrowser(drawn);
  const first = await opened();
  await userEvent.click(screen.getByRole("button", { name: "Zoom In" }));
  const zoom = { exact: true, name: "Zoom" };
  const level = screen.getByRole("button", zoom).element().textContent;
  await atRest();
  wheel(0, first.getBoundingClientRect().height * 4.6);
  const left = await atRest();
  expect(left).toBeGreaterThan(3);
  await screen.unmount();

  const again = await renderInBrowser(drawn);
  await opened(first);
  await expect.poll(place).toBeCloseTo(left, 1);
  await expect
    .element(again.getByRole("button", zoom))
    .toHaveTextContent(level);
});

it("goes to a page asked for while the file is opening again, at the zoom it was at", async () => {
  const at = (atPage: number, url: string) => (
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer atPage={atPage} filename="long.pdf" url={url} />
    </div>
  );
  const screen = await renderInBrowser(at(2, pdfOf(9)));
  await opened();
  await expect.poll(place).toBeCloseTo(1, 1);
  await userEvent.click(screen.getByRole("button", { name: "Zoom In" }));
  await atRest();
  const zoom = screen.getByRole("button", { exact: true, name: "Zoom" });
  const level = zoom.element().textContent;

  const before = pagesIn()[0];
  const written = pdfOf(9);
  await screen.rerender(at(2, written));
  await screen.rerender(at(7, written));
  await expect
    .poll(() => pagesIn().includes(before as HTMLElement))
    .toBe(false);
  await expect
    .element(screen.getByRole("textbox", { name: "Current page" }))
    .toHaveValue("7");
  await expect.poll(place).toBeCloseTo(6, 1);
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
        "[data-pdf-page] img",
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

it("follows a link to a place in the document and names one to a site", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="guide.pdf" url={pdfWithLinksAndContents()} />
    </div>,
  );
  await opened();

  await expect
    .element(page.getByRole("link", { name: "https://example.com/garden" }))
    .toHaveAttribute("href", "https://example.com/garden");

  await page.getByRole("button", { name: "Go to page 5" }).click();
  // Halfway down the fifth page.
  await expect.poll(place).toBeCloseTo(4.5, 1);

  // The keyboard stays with the page, so Space scrolls on rather than
  // pressing the link again.
  await userEvent.keyboard("{Shift>} {/Shift}");
  await expect.poll(place).toBeLessThan(4.3);
});

it("does not follow a link that text is dragged from", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="guide.pdf" url={pdfWithLinksAndContents()} />
    </div>,
  );
  await opened();
  const link = page.getByRole("button", { name: "Go to page 5" });
  await expect.element(link).toBeInTheDocument();
  const element = link.element();
  const box = element.getBoundingClientRect();
  const start = place();
  const at = (x: number) => ({
    bubbles: true,
    clientX: box.left + x,
    clientY: box.top + 5,
  });
  element.dispatchEvent(new PointerEvent("pointerdown", at(5)));
  element.dispatchEvent(new PointerEvent("pointerup", at(60)));
  element.dispatchEvent(new MouseEvent("click", at(60)));
  // A followed link has scrolled by the second frame.
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  expect(place()).toBe(start);

  element.dispatchEvent(new PointerEvent("pointerdown", at(5)));
  element.dispatchEvent(new MouseEvent("click", at(6)));
  await expect.poll(place).toBeGreaterThan(3);
});

it("goes to a chapter from the document's contents", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="guide.pdf" url={pdfWithLinksAndContents()} />
    </div>,
  );
  await opened();
  await page.getByRole("button", { name: "Show thumbnails" }).click();
  await page.getByRole("tab", { name: "Contents" }).click();
  expect(page.getByRole("button", { name: "Seeds 3" }).query()).toBeNull();

  await page.getByRole("button", { name: "Show what’s in Start" }).click();
  await page.getByRole("button", { name: "Seeds 3" }).click();
  await expect.poll(place).toBeCloseTo(2, 1);
  await expect
    .element(page.getByRole("button", { name: "Seeds 3" }))
    .toHaveAttribute("aria-current", "location");
});

it("leaves the rail to the thumbnails in a document with no contents", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer filename="long.pdf" url={pdfOf(4)} />
    </div>,
  );
  await opened();
  await page.getByRole("button", { name: "Show thumbnails" }).click();
  await expect
    .element(page.getByRole("button", { exact: true, name: "4" }))
    .toBeInTheDocument();
  expect(page.getByRole("tab").query()).toBeNull();
});

it("asks for a locked PDF's password once, also when the file is written again", async () => {
  const viewerAt = (url: string) => (
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <ViewerSurface
        fallback={<FilePreviewFallback filename="Taxes.pdf" />}
        resetKey="Taxes.pdf"
      >
        <PdfViewer filename="Taxes.pdf" url={url} />
      </ViewerSurface>
    </div>
  );
  const first = await renderInBrowser(viewerAt(LOCKED_PDF));
  const field = page.getByRole("textbox", { name: "Password" });
  await expect.element(field, { timeout: 10_000 }).toBeVisible();

  await field.fill("rake");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Incorrect password")).toBeVisible();

  await field.fill("garden");
  await page.getByRole("button", { name: "Unlock" }).click();
  await vi.waitFor(() => {
    expect(document.querySelector("[data-pdf-page] img")).not.toBeNull();
  });
  expect(field.query()).toBeNull();

  // A file written again comes at a new address.
  const drawn = document.querySelector("[data-pdf-page] img");
  const written = await (await fetch(LOCKED_PDF)).blob();
  await first.rerender(
    viewerAt(URL.createObjectURL(new Blob([written, "\n"]))),
  );
  await vi.waitFor(
    () => {
      const img = document.querySelector("[data-pdf-page] img");
      expect(img).not.toBeNull();
      expect(img).not.toBe(drawn);
    },
    { timeout: 10_000 },
  );
  expect(field.query()).toBeNull();

  await first.unmount();
  await renderInBrowser(viewerAt(LOCKED_PDF));
  await vi.waitFor(
    () => {
      expect(document.querySelector("[data-pdf-page] img")).not.toBeNull();
    },
    { timeout: 10_000 },
  );
  expect(field.query()).toBeNull();
});

// Each was drawn unturned, over the page after it.
it.each([
  { left: 0.05, rotate: 90, top: 0.05 },
  { left: 0.95, rotate: 180, top: 0.05 },
  { left: 0.95, rotate: 270, top: 0.95 },
])(
  "turns a page its PDF turns by $rotate degrees, links and all",
  async ({ left, rotate, top }) => {
    // The link is at the bottom left of the page before it is turned.
    const url = pdfUrl([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Rotate ${rotate} /Annots [5 0 R] >>`,
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] >>",
      "<< /Type /Annot /Subtype /Link /Rect [0 0 60 80] /A << /S /URI /URI (https://example.com/) >> >>",
    ]);
    await renderInBrowser(
      <div
        className="relative flex flex-col"
        style={{ height: 400, width: 700 }}
      >
        <PdfViewer filename="scan.pdf" url={url} />
      </div>,
    );
    await opened();
    const link = page.getByRole("link", { name: "https://example.com/" });
    await expect.element(link).toBeInTheDocument();
    const paper = link.element().closest("[data-pdf-page]");
    const sheet = paper?.getBoundingClientRect() ?? new DOMRect();
    const box = link.element().getBoundingClientRect();
    expect(sheet.width / sheet.height).toBeCloseTo(
      rotate === 180 ? 600 / 800 : 800 / 600,
      2,
    );
    expect((box.left + box.width / 2 - sheet.left) / sheet.width).toBeCloseTo(
      left,
      2,
    );
    expect((box.top + box.height / 2 - sheet.top) / sheet.height).toBeCloseTo(
      top,
      2,
    );
  },
);

// Pages resized in another frame than they are moved in show another part of
// the document first.
it("holds the middle of the view in every frame of a zoom", async () => {
  await renderInBrowser(
    <div className="relative flex flex-col" style={{ height: 400, width: 700 }}>
      <PdfViewer atPage={2} filename="long.pdf" url={pdfOf(4)} />
    </div>,
  );
  await opened();
  await expect.poll(place).toBeCloseTo(1, 1);
  wheel(0, 200);
  await atRest();
  const area = document.querySelector("[data-screen-scroll]");
  const middle = () => {
    const box = area?.getBoundingClientRect() ?? new DOMRect();
    const paper = document.querySelector('[data-pdf-page="2"]');
    const sheet = paper?.getBoundingClientRect() ?? new DOMRect();
    return {
      share: (box.top + box.height / 2 - sheet.top) / sheet.height,
      width: sheet.width,
    };
  };
  const before = middle();
  const zoomIn = page.getByRole("button", { name: "Zoom In" }).element();
  zoomIn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await new Promise(requestAnimationFrame);
  // Steps on from where the first press is going.
  zoomIn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const widths = [];
  for (let frame = 0; frame < 20; frame++) {
    await new Promise(requestAnimationFrame);
    const { share, width } = middle();
    expect(share).toBeCloseTo(before.share, 1);
    widths.push(width);
  }
  expect(widths).toEqual(widths.toSorted((a, b) => a - b));
  // 109% fits the width, so two steps are 110% and 125%.
  await expect.poll(() => middle().width).toBeCloseTo(612 * 1.25, 0);
});
