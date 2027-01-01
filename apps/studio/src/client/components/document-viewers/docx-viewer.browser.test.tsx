import { editedZip } from "@/tests/edited-zip";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import agreementUrl from "../../../tests/fixtures/marked-up-agreement.docx?url";
import { DocxViewer } from "./docx-viewer";

// The agreement's first page changes a fee from $5,000 to $9,000 with a
// comment on it, and its last adds a notice period, with another.
async function openAgreement() {
  const page = await renderInBrowser(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: 700,
        width: 1000,
      }}
    >
      <DocxViewer filename="agreement.docx" url={agreementUrl} />
    </div>,
  );
  const toggle = page.getByRole("button", {
    name: /changes and comments/,
  });
  await expect.element(toggle).toMatchTextContent("3 changes, 2 comments");
  return { page, toggle };
}

it("opens a marked-up document with its changes and comments, and hides them on a press", async () => {
  const { page, toggle } = await openAgreement();
  await expect.element(page.getByText("$5,000")).toBeVisible();
  await expect
    .element(page.getByText("Has finance approved this?"))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Resolve/ }))
    .not.toBeInTheDocument();

  await toggle.click();
  await expect.element(page.getByText("$5,000")).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Has finance approved this?"))
    .not.toBeInTheDocument();
  await expect.element(page.getByText("$9,000")).toBeVisible();
});

it("finds deleted words and comments while they show, on a page not yet drawn too", async () => {
  const { page, toggle } = await openAgreement();
  const search = page.getByRole("textbox", { name: "Search" });

  await search.fill("$5,000");
  await expect.element(page.getByText("1 of 1")).toBeVisible();
  await expect
    .poll(() => document.querySelectorAll("[data-docx-word-highlight]").length)
    .toBe(1);

  // Past the deletion on its line, so its place counts the deleted words.
  await search.fill("per month");
  await expect
    .poll(() => document.querySelectorAll("[data-docx-word-highlight]").length)
    .toBe(1);

  await search.fill("ask for 60");
  await expect.element(page.getByText("ask for 60")).toBeInViewport();
  expect(document.querySelector("mark")?.textContent).toBe("ask for 60");

  await toggle.click();
  await expect.element(page.getByText("No matches")).toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("keeps a comment's place as tall as its card each time comments show", async () => {
  const { page, toggle } = await openAgreement();
  const comment = page.getByText("Has finance approved this?");
  for (let times = 0; times < 3; times += 1) {
    await toggle.click();
    await expect.element(comment).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(comment).toBeVisible();
  }
  const place = document.querySelector<HTMLElement>(
    "[data-docx-gutter-annotation]",
  );
  const card = place?.firstElementChild;
  expect(card).toBeInstanceOf(HTMLElement);
  expect(place?.offsetHeight).toBe((card as HTMLElement).offsetHeight);
});

it("copies the whole document after Select All", async () => {
  const pages = Array.from(
    { length: 30 },
    (_, page) =>
      `<w:p><w:r><w:br w:type="page"/><w:t>Annex ${page + 1}</w:t></w:r></w:p>`,
  );
  const url = await editedZip(agreementUrl, "word/document.xml", (xml) =>
    xml.replace(/(?=<w:sectPr(?!.*<w:sectPr))/s, pages.join("")),
  );
  await renderInBrowser(
    <div
      className="select-text"
      data-testid="frame"
      style={{ display: "flex", flexDirection: "column", height: 700 }}
      tabIndex={-1}
    >
      <DocxViewer filename="agreement.docx" url={url} />
    </div>,
  );
  const drawn = () =>
    [...document.querySelectorAll("[data-docx-page-index]")]
      .map(({ textContent }) => textContent)
      .join(" ");
  // The first pages are there, hidden, while "Loading..." is all there is to select.
  await expect.poll(drawn, { timeout: 10_000 }).toContain("Annex 30");
  document.querySelector<HTMLElement>("[data-testid=frame]")?.focus();
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");

  const copy = () => {
    const copied = new DataTransfer();
    document.querySelector("[data-docx-page-index]")?.dispatchEvent(
      new ClipboardEvent("copy", {
        bubbles: true,
        cancelable: true,
        clipboardData: copied,
      }),
    );
    return copied.getData("text/plain");
  };
  // Once its words have been read out of the file.
  await expect
    .poll(copy)
    .toMatch(/^Support Services Agreement\n[^]*\nAnnex 30$/);

  // Part of it is the browser's to copy.
  const words = document.createTreeWalker(
    document.querySelector("[data-docx-page-index]") ?? document.body,
    NodeFilter.SHOW_TEXT,
  );
  getSelection()?.selectAllChildren(words.nextNode() ?? document.body);
  expect(copy()).toBe("");
});
