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
