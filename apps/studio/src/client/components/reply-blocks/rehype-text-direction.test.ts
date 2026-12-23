import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";

import { rehypeTextDirection } from "./rehype-text-direction";

const html = (markdown: string) =>
  renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { rehypePlugins: [rehypeTextDirection], remarkPlugins: [remarkGfm] },
      markdown,
    ),
  );

describe("rehypeTextDirection", () => {
  it("gives text from the left nothing", () => {
    expect(
      html("# Hi\n\nA שלום.\n\n- a\n\n> b\n\n| a |\n| --- |\n| 1 |"),
    ).not.toContain("dir=");
  });

  it.each([
    ["a paragraph", "שלום report.pdf", '<p dir="rtl">'],
    ["a heading", "## مرحبا", '<h2 dir="rtl">'],
    ["a paragraph opening with code", "`npm` התקינו", '<p dir="rtl">'],
    ["one opening with a number", "3.5 אחוזים", '<p dir="rtl">'],
    ["bold words", "**חשוב:** now", '<p dir="rtl">'],
    ["a list, whose items follow it", "- חלב\n\n- Bread", '<ul dir="rtl">'],
    ["an English list in a Hebrew one", "- חלב\n  - Bread", '<ul dir="ltr">'],
    ["a quote", "> ציטוט", '<blockquote dir="rtl">'],
  ])("turns %s", (_, markdown, tag) => {
    const drawn = html(markdown);
    expect(drawn).toContain(tag);
    expect(drawn).not.toMatch(/<(li|code|p dir="ltr")[^>]* dir=/);
  });

  it("reads a table in a Hebrew quote as one from the left", () => {
    const drawn = html("> ציטוט\n>\n> | לחם | Milk |\n> | --- | --- |");
    expect(drawn).toContain('<th dir="rtl">לחם</th><th>Milk</th>');
  });

  it("turns each cell by its own words", () => {
    expect(
      [
        ...html("| Item | מחיר |\n| --- | --- |\n| לחם | 12 |").matchAll(
          /<t[hd]( dir="rtl")?>/g,
        ),
      ].map(([, dir]) => Boolean(dir)),
    ).toEqual([false, true, true, false]);
  });
});
