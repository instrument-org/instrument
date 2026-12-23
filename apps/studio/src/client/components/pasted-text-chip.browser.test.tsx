import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { PastedTextChip } from "./pasted-text-chip";

const renderNarrow = async () => {
  await renderInBrowser(
    <div
      className="w-50 text-sm whitespace-pre-wrap select-text"
      data-testid="line"
    >
      Reply to{" "}
      <PastedTextChip text={"Thanks for sending it over\n".repeat(17)} />
    </div>,
  );
  return page.getByTestId("line").element();
};

it("shortens the words and keeps the count whole where the line is narrow", async () => {
  const line = await renderNarrow();
  const right = (element: Element) => element.getBoundingClientRect().right;
  const chip = page.getByRole("button").element();
  const count = page.getByText("· 17 lines", { exact: true }).element();

  expect(right(chip)).toBeLessThanOrEqual(right(line));
  expect(right(count)).toBeLessThan(right(chip));
});

it("copies in a selection as pasted text, without its opening words", async () => {
  const line = await renderNarrow();
  const selection = getSelection();
  selection?.selectAllChildren(line);

  expect(selection?.toString().trim()).toBe("Reply to Pasted text · 17 lines");
});
