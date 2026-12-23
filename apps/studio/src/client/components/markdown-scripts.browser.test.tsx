import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import { SessionMarkdown } from "./session-markdown";

function found(selector: string) {
  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`expected ${selector}`);
  }
  return element;
}

/** How far an element's words are from the edges of its box. */
function gaps(selector: string) {
  const element = found(selector);
  const range = document.createRange();
  range.selectNodeContents(element);
  const words = range.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return { left: words.left - box.left, right: box.right - words.right };
}

it("lays out a Hebrew block from the right and an English one from the left", async () => {
  await renderInBrowser(
    <SessionMarkdown
      markdown={[
        "שלום, הקובץ report.pdf מוכן, הריצו `a -- b`.",
        "- חלב\n- Bread",
        "> ציטוט",
        "| Item | מחיר |\n| --- | --- |\n| Milk | שבעה |\n| לחם | 12 |",
        "This one is in English, with שלום in it.",
      ].join("\n\n")}
    />,
  );
  expect(gaps("p[dir=rtl]").right).toBeLessThan(2);
  expect(gaps("table ~ p, :has(table) ~ p").left).toBeLessThan(2);
  expect(getComputedStyle(found("p code")).direction).toBe("ltr");
  // The markers and the quote's rule are on the side the words start.
  const list = getComputedStyle(found("ul"));
  expect(parseFloat(list.paddingRight)).toBeGreaterThan(8);
  expect(parseFloat(list.paddingLeft)).toBe(0);
  const quote = getComputedStyle(found("blockquote"));
  expect(parseFloat(quote.borderRightWidth)).toBeGreaterThan(0);
  expect(parseFloat(quote.borderLeftWidth)).toBe(0);
  expect(
    [...document.querySelectorAll("th, td")].map(
      (cell) => getComputedStyle(cell).direction,
    ),
  ).toEqual(["ltr", "rtl", "ltr", "rtl", "rtl", "ltr"]);
  // The rule between two columns, whichever way the cell before it reads.
  expect(
    [...document.querySelectorAll("tr > :first-child")].map(
      (cell) => getComputedStyle(cell).borderRightWidth,
    ),
  ).toEqual(["1px", "1px", "1px"]);
});

it.each([false, true])(
  "draws bold that ends on Chinese punctuation, streaming %s",
  async (isStreaming) => {
    await renderInBrowser(
      <SessionMarkdown
        isStreaming={isStreaming}
        markdown={"第一段。\n\n**注意：**请先保存。"}
      />,
    );
    expect(found("strong").textContent).toBe("注意：");
  },
);
