import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";

const html = (
  markdown: string,
  remarkPlugins = [remarkGfm, remarkCjkFriendly],
) =>
  renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins }, markdown),
  );

const bold = (markdown: string) =>
  [...html(markdown).matchAll(/<strong>(.*?)<\/strong>/g)].map(
    ([, words]) => words,
  );

describe("bold beside Chinese, Japanese and Korean punctuation", () => {
  it.each([
    ["**注意：**请先保存。", ["注意："]],
    ["これは**「重要」**です。", ["「重要」"]],
    ["먼저 **저장(필수)**하세요.", ["저장(필수)"]],
  ])("reads %s", (markdown, words) => {
    expect(bold(markdown)).toEqual(words);
  });

  it("leaves English bold and lone asterisks as they were", () => {
    const markdown =
      "**Note:** 2 ** 3 ** 4, a**b, un**believ**able, *really*, **end.**Then";
    expect(html(markdown)).toBe(html(markdown, [remarkGfm]));
  });

  it("reads each step of a reply still arriving, with no text lost", () => {
    const reply = "**注意：**请";
    const arriving = Array.from({ length: reply.length }, (_, index) =>
      html(reply.slice(0, index + 1)),
    );
    expect(arriving).toMatchInlineSnapshot(`
      [
        "<ul>
      <li></li>
      </ul>",
        "<p>**</p>",
        "<p>**注</p>",
        "<p>**注意</p>",
        "<p>**注意：</p>",
        "<p>*<em>注意：</em></p>",
        "<p><strong>注意：</strong></p>",
        "<p><strong>注意：</strong>请</p>",
      ]
    `);
  });
});
