import { describe, expect, it } from "vitest";

import { convertPage } from "./html-markdown";

const convertHTMLToMarkdown = (html: string) => convertPage(html).markdown;

describe("convertPage", () => {
  // A converter that builds a tree and then moves the children of every
  // element left open one at a time takes minutes here and runs past the
  // test's timeout; one that reads the page once takes milliseconds.
  it("converts a large page full of tags left open", () => {
    const page =
      "<h1>Records</h1><div><table><tr><td>" +
      "<p>Baptism <b>1820".repeat(100_000);
    expect(convertHTMLToMarkdown(page)).toMatch(/^# Records\n/);
  });

  it("keeps what a collapsed section says", () => {
    const page =
      "<details><summary>Can I return it?</summary><p>For 14 days.</p>" +
      "<details><summary>And sale items?</summary><p>No.</p></details></details>";
    expect(convertHTMLToMarkdown(page)).toBe(
      "Can I return it?\n\nFor 14 days.\n\nAnd sale items?\n\nNo.",
    );
  });

  it("keeps a section hidden until found, and leaves out one hidden outright", () => {
    expect(
      convertHTMLToMarkdown(
        '<div hidden="until-found">Spring lottery</div><div hidden>Menu</div><div hidden="hidden">Search</div>',
      ),
    ).toBe("Spring lottery");
  });

  it.each([
    [
      "its main element, past a heading in the header",
      "<header><h1>Europa</h1><ul><li>Travel</li></ul></header><main><p>Stay 90 days.</p></main>",
      "Stay 90 days.",
    ],
    [
      "its first h1 where it has no main",
      "<nav>Plan <a href='/x'>Visit</a></nav><h1>Permits</h1><p>Apply.</p><h1>Fees</h1>",
      "# Permits\n\nApply.\n\n# Fees",
    ],
    [
      "code before it left as written",
      "<pre>a\n\n\n\nb</pre><main>Text</main>",
      "Text",
    ],
    [
      "its top where neither says",
      "<div>Menu</div><p>Text</p>",
      "Menu\n\nText",
    ],
    [
      "its top where the heading is in a table",
      "<p>Menu</p><table><tr><td><h1>Title</h1></td></tr></table><p>Text</p>",
      "Menu\n\n| # Title |\n| --- |\n\nText",
    ],
  ])("finds where the page's content starts: %s", (_, html, content) => {
    const { mainStart, markdown } = convertPage(html);
    expect(markdown.slice(mainStart)).toBe(content);
  });

  it("leaves decimals, signs and hashtags as the page wrote them", () => {
    const text =
      "From 3.25 to 4.5 in 2024. A low of -5 or +2 - room #12, run --help.";
    expect(convertHTMLToMarkdown(`<p>${text}</p>`)).toBe(text);
  });

  it.each([
    ["a decimal", "<p>3.25 percent</p>", "3.25 percent"],
    ["a negative number", "<p>-5 degrees</p>", "-5 degrees"],
    ["a hashtag", "<p>#12 is free</p>", "#12 is free"],
    ["a flag", "<p>--help prints this</p>", "--help prints this"],
    ["a bullet", "<p>- milk</p>", "\\- milk"],
    ["a plus bullet", "<p>+ milk</p>", "\\+ milk"],
    ["a number and a dot", "<p>12. December</p>", "12\\. December"],
    ["a heading", "<p>## Notes</p>", "\\## Notes"],
    ["a rule", "<p>---</p>", "\\---"],
    ["dashes under a line", "<p>Total<br>--<br>4</p>", "Total  \n\\--  \n4"],
    ["a line after a break", "<p>To buy:<br>- milk</p>", "To buy:  \n\\- milk"],
    ["a quote", "<blockquote>1. milk</blockquote>", "> 1\\. milk"],
    ["a list item", "<ul><li>- milk</li></ul>", "- \\- milk"],
    ["a number in a title", "<h2>1. Milk</h2>", "## 1. Milk"],
    [
      "a cell",
      "<table><tr><th>- 1</th><th>#</th></tr></table>",
      "| - 1 | # |\n| --- | --- |",
    ],
    [
      "a row with no table to sit in",
      "<table><tr><td colspan=2>1. milk</td></tr></table>",
      "1\\. milk",
    ],
  ])("escapes only what opens a line as syntax: %s", (_, html, markdown) => {
    expect(convertHTMLToMarkdown(html)).toBe(markdown);
  });

  it.each([
    ["<p><span>1</span>. milk</p>", "1\\. milk"],
    ["<p><span>1</span>.5 liters</p>", "1.5 liters"],
    ["<p><span>-</span> milk</p>", "\\- milk"],
    ["<p><span>-</span>5 degrees</p>", "-5 degrees"],
    ["<p>- <b>milk</b></p>", "\\- **milk**"],
    ["<p><b>1</b>. milk</p>", "**1**. milk"],
    ["<p>room <b>#</b> 12</p>", "room **#** 12"],
    ['<p><a href="/a">- milk</a></p>', "[- milk](/a)"],
    ["<p>1<code>.</code> milk</p>", "1`.` milk"],
  ])("reads a line across its tags: %s", (html, markdown) => {
    expect(convertHTMLToMarkdown(html)).toBe(markdown);
  });

  it.each([
    ["<p>$19<sup>99</sup></p>", "$19^99"],
    ["<p>O(2<sup>n</sup>)</p>", "O(2^n)"],
    ["<p>(a+b)<sup><b>2</b></sup></p>", "(a+b)**^2**"],
    ["<p><code>10<sup>-3</sup></code></p>", "`10^-3`"],
    ["<p>the 5<sup>th</sup> of May</p>", "the 5th of May"],
    ["<p><sup>1</sup> See below</p>", "1 See below"],
    ['<p>said so<sup><a href="#n1">1</a></sup></p>', "said so[1](#n1)"],
    [
      "<table><tr><td>5</td><td><sup>1</sup> Net</td></tr></table>",
      "| 5 | 1 Net |\n| --- | --- |",
    ],
  ])("keeps a superscript apart from what it follows: %s", (html, markdown) => {
    expect(convertHTMLToMarkdown(html)).toBe(markdown);
  });
});
